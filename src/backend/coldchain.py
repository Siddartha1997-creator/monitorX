"""Appwrite TablesDB backend handlers for Cold-Chain (Entity -> Bridge -> Beacons)."""

import base64
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import time
import urllib.error
import urllib.parse


MAC_HEX_RE = re.compile(r"^[0-9A-F]{12}$")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _table_id(env_key: str, default: str) -> str:
    return os.environ.get(env_key, default).strip() or default


def normalize_mac(raw_mac: str) -> str:
    """Normalize a BLE MAC address to uppercase colon-separated AA:BB:CC:DD:EE:FF."""
    cleaned = re.sub(r"[^0-9A-Fa-f]", "", str(raw_mac or "")).upper()
    if not MAC_HEX_RE.match(cleaned):
        raise ValueError("Invalid MAC address: expected 12 hex characters (e.g. AA:BB:CC:DD:EE:FF)")
    return ":".join(cleaned[i : i + 2] for i in range(0, 12, 2))


def decode_beacon_ble_hex(raw_hex: str) -> dict:
    """Decode raw Beacon BLE service data hex (UUID 00005242-0000-1000-8000-00805f9b34fb)."""
    cleaned = re.sub(r"\s+", "", str(raw_hex or ""))
    data = bytes.fromhex(cleaned)
    if len(data) < 13:
        raise ValueError("Beacon payload must be at least 13 bytes")
    packet_type = data[10]
    if packet_type == 0x01:
        frac = data[12]
        temp = data[11] + (frac / 100.0 if frac < 100 else frac / 256.0)
        return {"packet_type": "0x01", "temperature_c": round(temp, 2)}
    if packet_type == 0x03:
        return {"packet_type": "0x03", "humidity": float(data[11])}
    return {"packet_type": f"0x{packet_type:02X}"}


def _list_rows(appwrite_req, endpoint: str, project_id: str, database_id: str, table_id: str, api_key: str, queries: list[dict] | None = None) -> list[dict]:
    query_list = queries or [
        {"method": "orderDesc", "attribute": "$createdAt"},
        {"method": "limit", "values": [200]},
    ]
    qs = urllib.parse.urlencode([("queries[]", json.dumps(q)) for q in query_list])
    url = f"{endpoint}/tablesdb/{database_id}/tables/{urllib.parse.quote(table_id, safe='')}/rows?{qs}"
    _, data = appwrite_req("GET", url, project_id, api_key)
    return data.get("rows") or []


def _get_row(appwrite_req, endpoint: str, project_id: str, database_id: str, table_id: str, row_id: str, api_key: str) -> dict | None:
    url = (
        f"{endpoint}/tablesdb/{database_id}/tables/"
        f"{urllib.parse.quote(table_id, safe='')}/rows/{urllib.parse.quote(row_id, safe='')}"
    )
    try:
        _, data = appwrite_req("GET", url, project_id, api_key)
        return data
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise


def _create_row(appwrite_req, endpoint: str, project_id: str, database_id: str, table_id: str, data_obj: dict, api_key: str, row_id: str = "unique()") -> tuple[int, dict]:
    url = f"{endpoint}/tablesdb/{database_id}/tables/{urllib.parse.quote(table_id, safe='')}/rows"
    return appwrite_req("POST", url, project_id, api_key, {"rowId": row_id, "data": data_obj})


def _update_row(appwrite_req, endpoint: str, project_id: str, database_id: str, table_id: str, row_id: str, data_obj: dict, api_key: str) -> tuple[int, dict]:
    url = (
        f"{endpoint}/tablesdb/{database_id}/tables/"
        f"{urllib.parse.quote(table_id, safe='')}/rows/{urllib.parse.quote(row_id, safe='')}"
    )
    return appwrite_req("PATCH", url, project_id, api_key, {"data": data_obj})


def _delete_row(appwrite_req, endpoint: str, project_id: str, database_id: str, table_id: str, row_id: str, api_key: str):
    url = (
        f"{endpoint}/tablesdb/{database_id}/tables/"
        f"{urllib.parse.quote(table_id, safe='')}/rows/{urllib.parse.quote(row_id, safe='')}"
    )
    try:
        appwrite_req("DELETE", url, project_id, api_key)
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            raise


def _check_admin_read_auth(req_headers: dict) -> bool:
    read_secret = os.environ.get("READ_SECRET", "").strip()
    if not read_secret:
        return True
    provided = req_headers.get("x-read-secret") or req_headers.get("x-device-secret", "")
    return hmac.compare_digest(provided, read_secret)


def _ensure_tables(context, appwrite_req, provision_cols, schemas_dir: Path, endpoint: str, project_id: str, database_id: str, api_key: str) -> list[dict]:
    """Ensure all Cold-Chain tables and columns exist from coldchain_*.json schemas."""
    results = []
    for path in sorted(schemas_dir.glob("coldchain_*.json")):
        spec = json.loads(path.read_text(encoding="utf-8"))
        table_id = spec["tableId"]
        table_name = spec.get("displayName") or table_id
        table_url = f"{endpoint}/tablesdb/{database_id}/tables/{urllib.parse.quote(table_id, safe='')}"
        try:
            appwrite_req("GET", table_url, project_id, api_key)
        except urllib.error.HTTPError as exc:
            if exc.code != 404:
                raise
            appwrite_req("POST", f"{endpoint}/tablesdb/{database_id}/tables", project_id, api_key, {"tableId": table_id, "name": table_name})

        entries = [(path.name, col) for col in spec.get("columns", [])]
        res, status = provision_cols(context, entries, endpoint, project_id, database_id, table_id, api_key)
        results.append({"table_id": table_id, "status": status, **res})
    return results


def _find_master(appwrite_req, endpoint: str, project_id: str, database_id: str, masters_table: str, api_key: str, master_id: str = "", device_uid: str = "") -> dict | None:
    if master_id:
        row = _get_row(appwrite_req, endpoint, project_id, database_id, masters_table, master_id, api_key)
        if row:
            return row
    if device_uid:
        rows = _list_rows(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            masters_table,
            api_key,
            [{"method": "equal", "attribute": "device_uid", "values": [device_uid]}, {"method": "limit", "values": [1]}],
        )
        if rows:
            return rows[0]
    return None


def _authorize_device(req_headers: dict, master: dict | None) -> bool:
    provided = req_headers.get("x-device-secret", "")
    if not provided:
        return False
    global_secret = os.environ.get("DEVICE_SECRET", "").strip()
    if global_secret and hmac.compare_digest(provided, global_secret):
        return True
    master_secret = str((master or {}).get("device_secret") or "").strip()
    if master_secret and hmac.compare_digest(provided, master_secret):
        return True
    return False


def _slugify(raw: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", str(raw or "").strip().lower()).strip("-")
    return cleaned[:64] or f"org-{secrets.token_hex(3)}"


def _auth_signing_secret() -> bytes:
    secret = (
        os.environ.get("AUTH_SECRET")
        or os.environ.get("DEVICE_SECRET")
        or os.environ.get("APPWRITE_API_KEY")
        or "monitorx-dev-secret"
    )
    return secret.encode("utf-8")


def _b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64u_decode(text: str) -> bytes:
    pad = "=" * ((4 - len(text) % 4) % 4)
    return base64.urlsafe_b64decode(text + pad)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120000)
    return f"pbkdf2_sha256$120000${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, iters_s, salt_hex, hash_hex = str(stored or "").split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(iters_s)
        )
        return hmac.compare_digest(digest.hex(), hash_hex)
    except Exception:
        return False


ROLE_DEVELOPER = "developer"
ROLE_ADMIN = "admin"
ROLE_SUPERVISOR = "supervisor"
ROLE_USER = "user"
VALID_ROLES = {ROLE_DEVELOPER, ROLE_ADMIN, ROLE_SUPERVISOR, ROLE_USER}


def _normalize_role(raw_role: str | None) -> str:
    r = str(raw_role or "").strip().lower()
    if r in {"developer", "superadmin", "dev"}:
        return ROLE_DEVELOPER
    if r in {"admin", "owner", "org_admin"}:
        return ROLE_ADMIN
    if r in {"supervisor", "entity_supervisor", "manager"}:
        return ROLE_SUPERVISOR
    return ROLE_USER


def _safe_user(user: dict) -> dict:
    return {
        "$id": user.get("$id"),
        "email": user.get("email"),
        "name": user.get("name"),
        "phone": user.get("phone") or "",
        "role": _normalize_role(user.get("role")),
        "org_id": user.get("org_id") or "",
        "entity_id": user.get("entity_id") or "",
        "status": user.get("status") or "active",
        "created_at": user.get("created_at"),
    }


def issue_auth_token(user: dict, ttl_sec: int = 7 * 86400) -> str:
    payload = {
        "uid": user["$id"],
        "email": user.get("email", ""),
        "role": _normalize_role(user.get("role")),
        "org_id": user.get("org_id") or "",
        "entity_id": user.get("entity_id") or "",
        "exp": int(time.time()) + ttl_sec,
    }
    encoded = _b64u_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = _b64u_encode(hmac.new(_auth_signing_secret(), encoded.encode("ascii"), hashlib.sha256).digest())
    return f"{encoded}.{sig}"


def verify_auth_token(token: str) -> dict | None:
    try:
        encoded, sig = str(token or "").strip().split(".", 1)
        expected = _b64u_encode(
            hmac.new(_auth_signing_secret(), encoded.encode("ascii"), hashlib.sha256).digest()
        )
        if not hmac.compare_digest(sig, expected):
            return None
        payload = json.loads(_b64u_decode(encoded).decode("utf-8"))
        if int(payload.get("exp") or 0) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def _extract_bearer_token(req_headers: dict) -> str:
    auth_hdr = req_headers.get("authorization", "").strip()
    if auth_hdr.lower().startswith("bearer "):
        return auth_hdr[7:].strip()
    return req_headers.get("x-auth-token", "").strip()


def _resolve_scope(req_headers: dict, query: dict, appwrite_req, endpoint: str, project_id: str, database_id: str, orgs_table: str, api_key: str) -> dict:
    """Resolve authenticated caller scope across developer / admin / supervisor / user."""
    org_key = req_headers.get("x-org-key", "").strip()
    if org_key:
        matches = _list_rows(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            orgs_table,
            api_key,
            [{"method": "equal", "attribute": "api_key", "values": [org_key]}, {"method": "limit", "values": [1]}],
        )
        if not matches:
            return {"ok": False}
        org_doc = matches[0]
        return {
            "ok": True,
            "role": ROLE_ADMIN,
            "user_id": "",
            "locked_org": org_doc,
            "locked_org_id": org_doc["$id"],
            "locked_entity_id": "",
            "effective_org_id": org_doc["$id"],
            "effective_entity_id": str(query.get("entity_id") or "").strip(),
        }

    token = _extract_bearer_token(req_headers)
    if token:
        claims = verify_auth_token(token)
        if not claims:
            return {"ok": False}
        role = _normalize_role(claims.get("role"))
        tok_org_id = str(claims.get("org_id") or "").strip()
        tok_entity_id = str(claims.get("entity_id") or "").strip()

        if role == ROLE_DEVELOPER:
            return {
                "ok": True,
                "role": ROLE_DEVELOPER,
                "user_id": str(claims.get("uid") or ""),
                "locked_org": None,
                "locked_org_id": "",
                "locked_entity_id": "",
                "effective_org_id": str(query.get("org_id") or "").strip(),
                "effective_entity_id": str(query.get("entity_id") or "").strip(),
            }

        if not tok_org_id:
            return {"ok": False}

        org_doc = _get_row(appwrite_req, endpoint, project_id, database_id, orgs_table, tok_org_id, api_key)
        if role == ROLE_SUPERVISOR and not tok_entity_id:
            return {"ok": False}

        locked_entity_id = tok_entity_id if role in {ROLE_SUPERVISOR, ROLE_USER} and tok_entity_id else ""
        return {
            "ok": True,
            "role": role,
            "user_id": str(claims.get("uid") or ""),
            "locked_org": org_doc,
            "locked_org_id": tok_org_id,
            "locked_entity_id": locked_entity_id,
            "effective_org_id": tok_org_id,
            "effective_entity_id": locked_entity_id or str(query.get("entity_id") or "").strip(),
        }

    if not _check_admin_read_auth(req_headers):
        return {"ok": False}

    return {
        "ok": True,
        "role": ROLE_DEVELOPER,
        "user_id": "",
        "locked_org": None,
        "locked_org_id": "",
        "locked_entity_id": "",
        "effective_org_id": str(query.get("org_id") or "").strip(),
        "effective_entity_id": str(query.get("entity_id") or "").strip(),
    }


def _row_in_scope(row: dict | None, scope: dict, *, entity_attr: str = "entity_id") -> bool:
    if not row:
        return False
    if scope["locked_org_id"] and str(row.get("org_id") or "") != scope["locked_org_id"]:
        return False
    if scope["locked_entity_id"]:
        target_eid = str(row.get(entity_attr) or "")
        if target_eid != scope["locked_entity_id"]:
            return False
    return True


def _filter_user_devices(masters: list[dict], beacons: list[dict], logs: list[dict], uid: str) -> tuple[list[dict], list[dict], list[dict]]:
    """Filter Bridges, Beacons, and Logs to items linked to uid (or via parent Bridge)."""
    if not uid:
        return [], [], []
    linked_masters = [m for m in masters if str(m.get("user_id") or "") == uid]
    linked_master_ids = {m["$id"] for m in linked_masters}
    linked_beacons = [
        b
        for b in beacons
        if str(b.get("user_id") or "") == uid or str(b.get("master_id") or "") in linked_master_ids
    ]
    linked_beacon_ids = {b["$id"] for b in linked_beacons}
    linked_logs = [
        l
        for l in logs
        if str(l.get("beacon_id") or "") in linked_beacon_ids
        or str(l.get("user_id") or "") == uid
    ]
    return linked_masters, linked_beacons, linked_logs


def _delete_with_scope(appwrite_req, endpoint: str, project_id: str, database_id: str, table_id: str, row_id: str, scope: dict, api_key: str, *, entity_attr: str = "entity_id") -> bool:
    if scope["locked_org_id"] or scope["locked_entity_id"]:
        row = _get_row(appwrite_req, endpoint, project_id, database_id, table_id, row_id, api_key)
        if not _row_in_scope(row, scope, entity_attr=entity_attr):
            return False
    _delete_row(appwrite_req, endpoint, project_id, database_id, table_id, row_id, api_key)
    return True


def handle_coldchain_request(
    *,
    context,
    method: str,
    path: str,
    req_headers: dict,
    parse_json_body,
    json_res,
    appwrite_req,
    provision_cols,
    schemas_dir: Path,
    endpoint: str,
    project_id: str,
    database_id: str,
    api_key: str,
):
    """Route /coldchain/* endpoints; returns response or None if path doesn't match."""
    if not path.startswith("/coldchain"):
        return None

    orgs_table = _table_id("COLDCHAIN_ORGS_TABLE", "organizations")
    users_table = _table_id("COLDCHAIN_USERS_TABLE", "coldchain_users")
    entities_table = _table_id("COLDCHAIN_ENTITIES_TABLE", "entities")
    masters_table = _table_id("COLDCHAIN_MASTERS_TABLE", "master_devices")
    beacons_table = _table_id("COLDCHAIN_BEACONS_TABLE", "temperature_beacons")
    logs_table = _table_id("COLDCHAIN_LOGS_TABLE", "temperature_logs")

    query = getattr(context.req, "query", None) or {}
    subpath = path[len("/coldchain"):] or "/"

    # --- Auth & Account Registration ---
    if method == "GET" and subpath == "/auth/status":
        all_users = _list_rows(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            users_table,
            api_key,
            [{"method": "limit", "values": [100]}],
        )
        has_dev = any(_normalize_role(u.get("role")) == ROLE_DEVELOPER for u in all_users)
        return json_res(
            context,
            {
                "ok": True,
                "has_users": len(all_users) > 0,
                "has_developer": has_dev,
            },
        )

    if method == "GET" and subpath == "/auth/me":
        claims = verify_auth_token(_extract_bearer_token(req_headers))
        if not claims:
            return json_res(context, {"error": "Invalid or expired session token"}, 401)
        user = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, claims["uid"], api_key)
        if not user:
            return json_res(context, {"error": "User not found"}, 404)
        org = (
            _get_row(appwrite_req, endpoint, project_id, database_id, orgs_table, user["org_id"], api_key)
            if user.get("org_id")
            else None
        )
        entity = (
            _get_row(appwrite_req, endpoint, project_id, database_id, entities_table, user["entity_id"], api_key)
            if user.get("entity_id")
            else None
        )
        return json_res(context, {"ok": True, "user": _safe_user(user), "org": org, "entity": entity})

    if method == "POST" and subpath in {"/auth/profile", "/auth/password"}:
        claims = verify_auth_token(_extract_bearer_token(req_headers))
        if not claims:
            return json_res(context, {"error": "Invalid or expired session token"}, 401)
        try:
            body = parse_json_body(context.req, allow_empty=False)
        except (ValueError, TypeError, json.JSONDecodeError):
            return json_res(context, {"error": "Invalid JSON"}, 400)
        if not isinstance(body, dict):
            return json_res(context, {"error": "JSON body must be an object"}, 400)
        user = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, claims["uid"], api_key)
        if not user:
            return json_res(context, {"error": "User not found"}, 404)

        if subpath == "/auth/profile":
            new_name = str(body.get("name") or "").strip()[:120]
            new_phone = str(body.get("phone") or "").strip()[:24]
            if not new_name:
                return json_res(context, {"error": "Name is required"}, 400)
            _, updated = _update_row(
                appwrite_req,
                endpoint,
                project_id,
                database_id,
                users_table,
                user["$id"],
                {"name": new_name, "phone": new_phone},
                api_key,
            )
            return json_res(context, {"ok": True, "user": _safe_user(updated)})

        current_pw = str(body.get("current_password") or "")
        new_pw = str(body.get("new_password") or "")
        if not verify_password(current_pw, user.get("password_hash", "")):
            return json_res(context, {"error": "Current password is incorrect"}, 401)
        if len(new_pw) < 6:
            return json_res(context, {"error": "New password must be at least 6 characters"}, 400)
        _update_row(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            users_table,
            user["$id"],
            {"password_hash": hash_password(new_pw)},
            api_key,
        )
        return json_res(context, {"ok": True, "message": "Password updated"})

    if method == "POST" and subpath in {"/auth/register", "/auth/login"}:
        try:
            body = parse_json_body(context.req, allow_empty=False)
        except (ValueError, TypeError, json.JSONDecodeError):
            return json_res(context, {"error": "Invalid JSON"}, 400)
        if not isinstance(body, dict):
            return json_res(context, {"error": "JSON body must be an object"}, 400)

        email = str(body.get("email") or "").strip().lower()[:160]
        password = str(body.get("password") or "")
        if not email or "@" not in email:
            return json_res(context, {"error": "Valid email address is required"}, 400)

        if subpath == "/auth/login":
            if not password:
                return json_res(context, {"error": "Password is required"}, 400)
            matches = _list_rows(
                appwrite_req,
                endpoint,
                project_id,
                database_id,
                users_table,
                api_key,
                [{"method": "equal", "attribute": "email", "values": [email]}, {"method": "limit", "values": [1]}],
            )
            if not matches or not verify_password(password, matches[0].get("password_hash", "")):
                return json_res(context, {"error": "Invalid email or password"}, 401)
            user = matches[0]
            org = (
                _get_row(appwrite_req, endpoint, project_id, database_id, orgs_table, user["org_id"], api_key)
                if user.get("org_id")
                else None
            )
            entity = (
                _get_row(appwrite_req, endpoint, project_id, database_id, entities_table, user["entity_id"], api_key)
                if user.get("entity_id")
                else None
            )
            return json_res(context, {"ok": True, "token": issue_auth_token(user), "user": _safe_user(user), "org": org, "entity": entity})

        # Register flow
        name = str(body.get("name") or "").strip()[:120]
        if not name:
            return json_res(context, {"error": "Full name is required"}, 400)
        if len(password) < 6:
            return json_res(context, {"error": "Password must be at least 6 characters"}, 400)

        existing = _list_rows(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            users_table,
            api_key,
            [{"method": "equal", "attribute": "email", "values": [email]}, {"method": "limit", "values": [1]}],
        )
        if existing:
            return json_res(context, {"error": "An account with this email already exists"}, 409)

        all_users = _list_rows(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            users_table,
            api_key,
            [{"method": "limit", "values": [100]}],
        )
        has_dev = any(_normalize_role(u.get("role")) == ROLE_DEVELOPER for u in all_users)

        org = None
        entity = None
        org_id = str(body.get("org_id") or "").strip()
        org_key_join = str(body.get("org_key") or "").strip()
        entity_id = str(body.get("entity_id") or "").strip()
        org_name = str(body.get("org_name") or "").strip()[:160]
        claim_dev = bool(body.get("claim_developer"))

        if (not has_dev and (claim_dev or (not org_name and not org_id and not org_key_join))):
            role = ROLE_DEVELOPER
            org_id = ""
            entity_id = ""
        elif org_name:
            org_payload = {
                "name": org_name,
                "slug": _slugify(org_name),
                "plan_tier": str(body.get("plan_tier") or "starter").strip()[:32],
                "billing_state": str(body.get("billing_state") or "Karnataka").strip()[:80],
                "gstin": str(body.get("gstin") or "").strip().upper()[:24],
                "api_key": f"org_{secrets.token_hex(16)}",
                "contact_email": email,
                "contact_phone": str(body.get("phone") or "").strip()[:24],
                "status": "active",
                "created_at": _utc_now_iso(),
            }
            _, org = _create_row(appwrite_req, endpoint, project_id, database_id, orgs_table, org_payload, api_key)
            org_id = org["$id"]
            entity_id = ""
            role = ROLE_ADMIN
        elif org_key_join:
            key_matches = _list_rows(
                appwrite_req,
                endpoint,
                project_id,
                database_id,
                orgs_table,
                api_key,
                [{"method": "equal", "attribute": "api_key", "values": [org_key_join]}, {"method": "limit", "values": [1]}],
            )
            if not key_matches:
                return json_res(context, {"error": "Invalid Organization Key (x-org-key)"}, 404)
            org = key_matches[0]
            org_id = org["$id"]
            role = ROLE_USER
            if entity_id:
                entity = _get_row(appwrite_req, endpoint, project_id, database_id, entities_table, entity_id, api_key)
                if not entity or str(entity.get("org_id") or "") != org_id:
                    return json_res(context, {"error": "Selected entity does not belong to organization"}, 400)
        elif org_id:
            org = _get_row(appwrite_req, endpoint, project_id, database_id, orgs_table, org_id, api_key)
            if not org:
                return json_res(context, {"error": "Selected organization not found"}, 404)
            role = ROLE_USER
            if entity_id:
                entity = _get_row(appwrite_req, endpoint, project_id, database_id, entities_table, entity_id, api_key)
                if not entity or str(entity.get("org_id") or "") != org_id:
                    return json_res(context, {"error": "Selected entity does not belong to organization"}, 400)
        else:
            return json_res(
                context,
                {"error": "Provide an Organization Name to create an org, or an Organization Key to join one."},
                400,
            )

        user_payload = {
            "email": email,
            "name": name,
            "phone": str(body.get("phone") or "").strip()[:24],
            "password_hash": hash_password(password),
            "role": role,
            "org_id": org_id,
            "entity_id": entity_id,
            "status": "active",
            "created_at": _utc_now_iso(),
        }
        _, user = _create_row(appwrite_req, endpoint, project_id, database_id, users_table, user_payload, api_key)
        return json_res(
            context,
            {"ok": True, "token": issue_auth_token(user), "user": _safe_user(user), "org": org, "entity": entity},
            201,
        )

    # --- Bridge Gateway: fetch assigned Beacon whitelist ---
    if method == "GET" and subpath in {"/bridge/config", "/master/config"}:
        bridge_id = str(query.get("bridge_id") or query.get("master_id") or "").strip()
        device_uid = str(query.get("device_uid") or query.get("bridge_uid") or "").strip()
        if not bridge_id and not device_uid:
            return json_res(context, {"error": "Pass bridge_id or device_uid query parameter"}, 400)

        master = _find_master(appwrite_req, endpoint, project_id, database_id, masters_table, api_key, bridge_id, device_uid)
        if not master:
            return json_res(context, {"error": "Bridge not found"}, 404)
        if not _authorize_device(req_headers, master):
            return json_res(context, {"error": "Unauthorized bridge secret"}, 401)

        beacons = _list_rows(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            beacons_table,
            api_key,
            [{"method": "equal", "attribute": "master_id", "values": [master["$id"]]}, {"method": "limit", "values": [100]}],
        )
        return json_res(
            context,
            {
                "ok": True,
                "bridge_id": master["$id"],
                "master_id": master["$id"],
                "entity_id": master.get("entity_id"),
                "device_uid": master.get("device_uid"),
                "scan_interval_sec": master.get("scan_interval_sec") or 60,
                "beacons": [
                    {
                        "beacon_id": b["$id"],
                        "name": b.get("name"),
                        "mac": b.get("mac_address"),
                        "zone_name": b.get("zone_name") or "",
                        "min_temp_c": b.get("min_temp_c"),
                        "max_temp_c": b.get("max_temp_c"),
                    }
                    for b in beacons
                ],
            },
        )

    # --- Bridge Gateway: ingest Beacon temperature readings ---
    if method == "POST" and subpath == "/telemetry":
        try:
            body = parse_json_body(context.req, allow_empty=False)
        except (ValueError, TypeError, json.JSONDecodeError):
            return json_res(context, {"error": "Invalid JSON"}, 400)
        if not isinstance(body, dict):
            return json_res(context, {"error": "JSON body must be an object"}, 400)

        master = _find_master(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            masters_table,
            api_key,
            str(body.get("bridge_id") or body.get("master_id") or "").strip(),
            str(body.get("device_uid") or body.get("bridge_uid") or "").strip(),
        )
        if not master:
            return json_res(context, {"error": "Registered bridge not found"}, 404)
        if not _authorize_device(req_headers, master):
            return json_res(context, {"error": "Unauthorized bridge secret"}, 401)

        raw_readings = body.get("readings")
        if not isinstance(raw_readings, list):
            raw_readings = [body]

        master_beacons = _list_rows(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            beacons_table,
            api_key,
            [{"method": "equal", "attribute": "master_id", "values": [master["$id"]]}, {"method": "limit", "values": [100]}],
        )
        by_mac = {str(b.get("mac_address") or "").upper(): b for b in master_beacons}
        by_id = {b["$id"]: b for b in master_beacons}

        now_iso = _utc_now_iso()
        ingested = []
        skipped = []

        for item in raw_readings[:50]:
            if not isinstance(item, dict):
                continue

            beacon = by_id.get(str(item.get("beacon_id") or "").strip())
            mac = ""
            if item.get("mac_address") or item.get("mac"):
                try:
                    mac = normalize_mac(item.get("mac_address") or item.get("mac"))
                except ValueError as exc:
                    skipped.append({"reason": str(exc)})
                    continue
                if not beacon:
                    beacon = by_mac.get(mac)
            elif beacon:
                mac = str(beacon.get("mac_address") or "").upper()

            if not beacon:
                skipped.append({"mac": mac or None, "reason": "beacon_not_registered_for_bridge"})
                continue

            decoded = {}
            if item.get("raw_hex"):
                try:
                    decoded = decode_beacon_ble_hex(item["raw_hex"])
                except ValueError as exc:
                    skipped.append({"mac": mac, "reason": str(exc)})
                    continue

            temp_val = item.get("temperature_c", item.get("temperature", decoded.get("temperature_c")))
            if temp_val is None:
                skipped.append({"mac": mac, "reason": "missing_temperature_c"})
                continue
            temp_c = round(float(temp_val), 2)

            hum_val = item.get("humidity", decoded.get("humidity"))
            humidity = round(float(hum_val), 1) if hum_val is not None else beacon.get("last_humidity")
            rssi_val = item.get("rssi")
            rssi = int(rssi_val) if rssi_val is not None else beacon.get("last_rssi")
            recorded_at = str(item.get("recorded_at") or now_iso)
            packet_type = str(item.get("packet_type") or decoded.get("packet_type") or "beacon_ble")

            min_t = beacon.get("min_temp_c")
            max_t = beacon.get("max_temp_c")
            alert_state = "ok"
            in_range = True
            if max_t is not None and temp_c > float(max_t):
                alert_state = "high"
                in_range = False
            elif min_t is not None and temp_c < float(min_t):
                alert_state = "low"
                in_range = False

            log_payload = {
                "org_id": master.get("org_id") or beacon.get("org_id") or "",
                "entity_id": master["entity_id"],
                "master_id": master["$id"],
                "beacon_id": beacon["$id"],
                "user_id": beacon.get("user_id") or master.get("user_id") or "",
                "mac_address": mac,
                "temperature_c": temp_c,
                "humidity": float(humidity) if humidity is not None else None,
                "rssi": rssi,
                "packet_type": packet_type,
                "in_range": in_range,
                "recorded_at": recorded_at,
            }
            _, created_log = _create_row(appwrite_req, endpoint, project_id, database_id, logs_table, log_payload, api_key)

            beacon_patch = {
                "last_temp_c": temp_c,
                "last_seen_at": now_iso,
                "alert_state": alert_state,
            }
            if humidity is not None:
                beacon_patch["last_humidity"] = float(humidity)
            if rssi is not None:
                beacon_patch["last_rssi"] = int(rssi)
            _update_row(appwrite_req, endpoint, project_id, database_id, beacons_table, beacon["$id"], beacon_patch, api_key)

            ingested.append(
                {
                    "log_id": created_log.get("$id"),
                    "beacon_id": beacon["$id"],
                    "mac_address": mac,
                    "temperature_c": temp_c,
                    "in_range": in_range,
                    "alert_state": alert_state,
                }
            )

        _update_row(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            masters_table,
            master["$id"],
            {"last_seen_at": now_iso, "status": "online"},
            api_key,
        )
        return json_res(context, {"ok": True, "ingested": len(ingested), "skipped": skipped, "results": ingested}, 201)

    # --- UI / Admin Routes (RBAC: Developer / Admin / Supervisor / User) ---
    scope = _resolve_scope(req_headers, query, appwrite_req, endpoint, project_id, database_id, orgs_table, api_key)
    if not scope["ok"]:
        return json_res(context, {"error": "Unauthorized"}, 401)

    role = scope["role"]
    locked_org = scope["locked_org"]
    locked_org_id = scope["locked_org_id"]
    locked_entity_id = scope["locked_entity_id"]
    effective_org_id = scope["effective_org_id"]
    effective_entity_id = scope["effective_entity_id"]

    if method == "POST" and subpath == "/schema/sync":
        if role != ROLE_DEVELOPER:
            return json_res(context, {"error": "Only Developer can sync schemas"}, 403)
        results = _ensure_tables(context, appwrite_req, provision_cols, schemas_dir, endpoint, project_id, database_id, api_key)
        return json_res(context, {"ok": True, "tables": results}, 200)

    if method == "GET" and subpath == "/orgs":
        if locked_org:
            return json_res(context, {"ok": True, "orgs": [locked_org], "scoped_org_id": locked_org_id})
        if locked_org_id:
            return json_res(context, {"ok": True, "orgs": [], "scoped_org_id": locked_org_id})
        orgs = _list_rows(appwrite_req, endpoint, project_id, database_id, orgs_table, api_key)
        return json_res(context, {"ok": True, "orgs": orgs, "scoped_org_id": ""})

    if method == "GET" and subpath == "/overview":
        orgs = ([locked_org] if locked_org else []) if locked_org_id else _list_rows(appwrite_req, endpoint, project_id, database_id, orgs_table, api_key)

        entity_queries = [{"method": "orderDesc", "attribute": "$createdAt"}, {"method": "limit", "values": [250]}]
        child_queries = [{"method": "orderDesc", "attribute": "$createdAt"}, {"method": "limit", "values": [250]}]
        log_queries = [{"method": "orderDesc", "attribute": "recorded_at"}, {"method": "limit", "values": [120]}]

        if effective_org_id:
            org_filter = {"method": "equal", "attribute": "org_id", "values": [effective_org_id]}
            entity_queries.append(org_filter)
            child_queries.append(org_filter)
            log_queries.append(org_filter)

        if locked_entity_id:
            entity_queries.append({"method": "equal", "attribute": "$id", "values": [locked_entity_id]})
            ent_filter = {"method": "equal", "attribute": "entity_id", "values": [locked_entity_id]}
            child_queries.append(ent_filter)
            log_queries.append(ent_filter)
        elif effective_entity_id:
            ent_filter = {"method": "equal", "attribute": "entity_id", "values": [effective_entity_id]}
            child_queries.append(ent_filter)
            log_queries.append(ent_filter)

        entities = _list_rows(appwrite_req, endpoint, project_id, database_id, entities_table, api_key, entity_queries)
        masters = _list_rows(appwrite_req, endpoint, project_id, database_id, masters_table, api_key, child_queries)
        beacons = _list_rows(appwrite_req, endpoint, project_id, database_id, beacons_table, api_key, child_queries)
        logs = _list_rows(appwrite_req, endpoint, project_id, database_id, logs_table, api_key, log_queries)

        filter_uid = str(query.get("user_id") or "").strip()
        if role == ROLE_USER and scope["user_id"]:
            masters, beacons, logs = _filter_user_devices(masters, beacons, logs, scope["user_id"])
            self_row = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, scope["user_id"], api_key)
            users = [_safe_user(self_row)] if self_row else []
        else:
            if filter_uid:
                masters, beacons, logs = _filter_user_devices(masters, beacons, logs, filter_uid)
            user_queries = [{"method": "orderDesc", "attribute": "$createdAt"}, {"method": "limit", "values": [200]}]
            if effective_org_id:
                user_queries.append({"method": "equal", "attribute": "org_id", "values": [effective_org_id]})
            if locked_entity_id:
                user_queries.append({"method": "equal", "attribute": "entity_id", "values": [locked_entity_id]})
            raw_users = _list_rows(appwrite_req, endpoint, project_id, database_id, users_table, api_key, user_queries)
            users = [_safe_user(u) for u in raw_users]

        return json_res(
            context,
            {
                "ok": True,
                "role": role,
                "scoped_org_id": locked_org_id,
                "scoped_entity_id": locked_entity_id,
                "orgs": orgs,
                "entities": entities,
                "masters": masters,
                "bridges": masters,
                "beacons": beacons,
                "logs": logs,
                "users": users,
            },
        )

    if method == "GET" and subpath == "/users":
        if role == ROLE_USER and scope["user_id"]:
            self_row = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, scope["user_id"], api_key)
            return json_res(context, {"ok": True, "users": [_safe_user(self_row)] if self_row else []})
        user_queries = [{"method": "orderDesc", "attribute": "$createdAt"}, {"method": "limit", "values": [200]}]
        if effective_org_id:
            user_queries.append({"method": "equal", "attribute": "org_id", "values": [effective_org_id]})
        if locked_entity_id:
            user_queries.append({"method": "equal", "attribute": "entity_id", "values": [locked_entity_id]})
        raw_users = _list_rows(appwrite_req, endpoint, project_id, database_id, users_table, api_key, user_queries)
        return json_res(context, {"ok": True, "users": [_safe_user(u) for u in raw_users]})

    if method == "GET" and subpath == "/entities":
        queries = [{"method": "orderDesc", "attribute": "$createdAt"}, {"method": "limit", "values": [250]}]
        if effective_org_id:
            queries.append({"method": "equal", "attribute": "org_id", "values": [effective_org_id]})
        if locked_entity_id:
            queries.append({"method": "equal", "attribute": "$id", "values": [locked_entity_id]})
        return json_res(context, {"ok": True, "entities": _list_rows(appwrite_req, endpoint, project_id, database_id, entities_table, api_key, queries)})

    if method == "GET" and subpath in {"/bridges", "/masters"}:
        queries = [{"method": "orderDesc", "attribute": "$createdAt"}, {"method": "limit", "values": [250]}]
        if effective_org_id:
            queries.append({"method": "equal", "attribute": "org_id", "values": [effective_org_id]})
        if effective_entity_id:
            queries.append({"method": "equal", "attribute": "entity_id", "values": [effective_entity_id]})
        rows = _list_rows(appwrite_req, endpoint, project_id, database_id, masters_table, api_key, queries)
        if role == ROLE_USER and scope["user_id"]:
            rows = [m for m in rows if str(m.get("user_id") or "") == scope["user_id"]]
        elif query.get("user_id"):
            uid_f = str(query["user_id"]).strip()
            rows = [m for m in rows if str(m.get("user_id") or "") == uid_f]
        return json_res(context, {"ok": True, "bridges": rows, "masters": rows})

    if method == "GET" and subpath == "/beacons":
        queries = [{"method": "orderDesc", "attribute": "$createdAt"}, {"method": "limit", "values": [250]}]
        if effective_org_id:
            queries.append({"method": "equal", "attribute": "org_id", "values": [effective_org_id]})
        if effective_entity_id:
            queries.append({"method": "equal", "attribute": "entity_id", "values": [effective_entity_id]})
        bridge_filter = query.get("bridge_id") or query.get("master_id")
        if bridge_filter:
            queries.append({"method": "equal", "attribute": "master_id", "values": [str(bridge_filter)]})
        rows = _list_rows(appwrite_req, endpoint, project_id, database_id, beacons_table, api_key, queries)
        if role == ROLE_USER and scope["user_id"]:
            rows = [b for b in rows if str(b.get("user_id") or "") == scope["user_id"]]
        elif query.get("user_id"):
            uid_f = str(query["user_id"]).strip()
            rows = [b for b in rows if str(b.get("user_id") or "") == uid_f]
        return json_res(context, {"ok": True, "beacons": rows})

    if method == "GET" and subpath == "/logs":
        try:
            limit = max(1, min(int(query.get("limit", 100)), 500))
        except (TypeError, ValueError):
            limit = 100
        queries = [{"method": "orderDesc", "attribute": "recorded_at"}, {"method": "limit", "values": [limit]}]
        if effective_org_id:
            queries.append({"method": "equal", "attribute": "org_id", "values": [effective_org_id]})
        if effective_entity_id:
            queries.append({"method": "equal", "attribute": "entity_id", "values": [effective_entity_id]})
        bridge_filter = query.get("bridge_id") or query.get("master_id")
        if bridge_filter:
            queries.append({"method": "equal", "attribute": "master_id", "values": [str(bridge_filter)]})
        if query.get("beacon_id"):
            queries.append({"method": "equal", "attribute": "beacon_id", "values": [str(query["beacon_id"])]})
        return json_res(context, {"ok": True, "logs": _list_rows(appwrite_req, endpoint, project_id, database_id, logs_table, api_key, queries)})

    if method not in {"POST", "DELETE"}:
        return json_res(context, {"error": f"Method/path not found: {method} {path}"}, 404)

    try:
        body = parse_json_body(context.req, allow_empty=(method == "DELETE" or subpath == "/demo/sync"))
    except (ValueError, TypeError, json.JSONDecodeError):
        return json_res(context, {"error": "Invalid JSON"}, 400)
    if not isinstance(body, dict):
        return json_res(context, {"error": "JSON body must be an object"}, 400)

    # --- Demo Mode Seed Sync (inserts demo fleet & logs into Appwrite TablesDB) ---
    if method == "POST" and subpath == "/demo/sync":
        if role == ROLE_USER:
            return json_res(context, {"error": "Read-only users cannot seed demo data"}, 403)

        now_iso = _utc_now_iso()
        existing_orgs = _list_rows(appwrite_req, endpoint, project_id, database_id, orgs_table, api_key, [{"method": "limit", "values": [250]}])
        existing_entities = _list_rows(appwrite_req, endpoint, project_id, database_id, entities_table, api_key, [{"method": "limit", "values": [250]}])
        existing_masters = _list_rows(appwrite_req, endpoint, project_id, database_id, masters_table, api_key, [{"method": "limit", "values": [250]}])
        existing_beacons = _list_rows(appwrite_req, endpoint, project_id, database_id, beacons_table, api_key, [{"method": "limit", "values": [250]}])

        orgs_by_slug = {str(o.get("slug") or "").lower(): o for o in existing_orgs}
        orgs_by_id = {o["$id"]: o for o in existing_orgs}
        masters_by_uid = {str(m.get("device_uid") or "").upper(): m for m in existing_masters}
        beacons_by_mac = {str(b.get("mac_address") or "").upper(): b for b in existing_beacons}

        created_counts = {"orgs": 0, "entities": 0, "bridges": 0, "beacons": 0, "logs": 0}

        def ensure_org(spec: dict) -> dict:
            slug = _slugify(spec["slug"])
            if slug in orgs_by_slug:
                return orgs_by_slug[slug]
            _, row = _create_row(
                appwrite_req,
                endpoint,
                project_id,
                database_id,
                orgs_table,
                {
                    "name": spec["name"],
                    "slug": slug,
                    "plan_tier": spec["plan_tier"],
                    "billing_state": spec["billing_state"],
                    "gstin": spec["gstin"],
                    "api_key": f"org_{secrets.token_hex(12)}",
                    "contact_email": spec["contact_email"],
                    "contact_phone": spec["contact_phone"],
                    "status": "active",
                    "created_at": now_iso,
                },
                api_key,
            )
            orgs_by_slug[slug] = row
            orgs_by_id[row["$id"]] = row
            created_counts["orgs"] += 1
            return row

        def ensure_entity(org_id: str, spec: dict) -> dict:
            for ent in existing_entities:
                if ent.get("org_id") == org_id and str(ent.get("name") or "").lower() == spec["name"].lower():
                    return ent
            _, row = _create_row(
                appwrite_req,
                endpoint,
                project_id,
                database_id,
                entities_table,
                {
                    "org_id": org_id,
                    "name": spec["name"],
                    "entity_type": spec["entity_type"],
                    "city": spec["city"],
                    "state": spec["state"],
                    "pincode": spec["pincode"],
                    "address": spec.get("address", ""),
                    "contact_name": spec.get("contact_name", ""),
                    "contact_phone": spec.get("contact_phone", ""),
                    "license_number": spec.get("license_number", ""),
                    "status": "active",
                    "created_at": now_iso,
                },
                api_key,
            )
            existing_entities.append(row)
            created_counts["entities"] += 1
            return row

        def ensure_bridge(entity_doc: dict, spec: dict) -> dict:
            uid = spec["device_uid"].upper()
            if uid in masters_by_uid:
                return masters_by_uid[uid]
            _, row = _create_row(
                appwrite_req,
                endpoint,
                project_id,
                database_id,
                masters_table,
                {
                    "org_id": entity_doc.get("org_id") or "",
                    "entity_id": entity_doc["$id"],
                    "name": spec["name"],
                    "device_uid": uid,
                    "hardware_type": spec.get("hardware_type", "bridge"),
                    "firmware_version": "1.0.0",
                    "device_secret": f"mx_{secrets.token_hex(12)}",
                    "scan_interval_sec": 30,
                    "status": "online",
                    "last_seen_at": now_iso,
                    "created_at": now_iso,
                },
                api_key,
            )
            masters_by_uid[uid] = row
            created_counts["bridges"] += 1
            return row

        def ensure_beacon_and_log(bridge_doc: dict, spec: dict) -> None:
            mac = normalize_mac(spec["mac_address"])
            if mac in beacons_by_mac:
                beacon_doc = beacons_by_mac[mac]
            else:
                _, beacon_doc = _create_row(
                    appwrite_req,
                    endpoint,
                    project_id,
                    database_id,
                    beacons_table,
                    {
                        "org_id": bridge_doc.get("org_id") or "",
                        "entity_id": bridge_doc["entity_id"],
                        "master_id": bridge_doc["$id"],
                        "name": spec["name"],
                        "mac_address": mac,
                        "model": "Beacon",
                        "zone_name": spec["zone_name"],
                        "min_temp_c": float(spec["min_temp_c"]),
                        "max_temp_c": float(spec["max_temp_c"]),
                        "alert_state": "offline",
                        "created_at": now_iso,
                    },
                    api_key,
                )
                beacons_by_mac[mac] = beacon_doc
                created_counts["beacons"] += 1

            temp_c = round(float(spec["sample_temp_c"]), 2)
            min_t = float(beacon_doc.get("min_temp_c") or spec["min_temp_c"])
            max_t = float(beacon_doc.get("max_temp_c") or spec["max_temp_c"])
            in_range = min_t <= temp_c <= max_t
            alert_state = "ok" if in_range else ("high" if temp_c > max_t else "low")
            hum = float(spec["sample_humidity"])
            rssi = int(spec["sample_rssi"])

            _create_row(
                appwrite_req,
                endpoint,
                project_id,
                database_id,
                logs_table,
                {
                    "org_id": bridge_doc.get("org_id") or "",
                    "entity_id": bridge_doc["entity_id"],
                    "master_id": bridge_doc["$id"],
                    "beacon_id": beacon_doc["$id"],
                    "mac_address": mac,
                    "temperature_c": temp_c,
                    "humidity": hum,
                    "rssi": rssi,
                    "packet_type": "0x01",
                    "in_range": in_range,
                    "recorded_at": now_iso,
                },
                api_key,
            )
            _update_row(
                appwrite_req,
                endpoint,
                project_id,
                database_id,
                beacons_table,
                beacon_doc["$id"],
                {
                    "last_temp_c": temp_c,
                    "last_humidity": hum,
                    "last_rssi": rssi,
                    "last_seen_at": now_iso,
                    "alert_state": alert_state,
                },
                api_key,
            )
            _update_row(
                appwrite_req,
                endpoint,
                project_id,
                database_id,
                masters_table,
                bridge_doc["$id"],
                {"last_seen_at": now_iso, "status": "online"},
                api_key,
            )
            created_counts["logs"] += 1

        if role == ROLE_DEVELOPER:
            org1 = ensure_org({
                "name": "Apollo Vaccine Distribution",
                "slug": "apollo-vaccine-demo",
                "plan_tier": "growth",
                "billing_state": "Karnataka",
                "gstin": "29AAACA1234B1Z5",
                "contact_email": "ops@apollodemo.in",
                "contact_phone": "+91 8041234567",
            })
            org2 = ensure_org({
                "name": "MedPlus Cold Labs",
                "slug": "medplus-cold-demo",
                "plan_tier": "starter",
                "billing_state": "Maharashtra",
                "gstin": "27AABCM5678C1Z2",
                "contact_email": "ops@medplusdemo.in",
                "contact_phone": "+91 2249876543",
            })
            ent1 = ensure_entity(org1["$id"], {"name": "Indiranagar Pharmacy Hub", "entity_type": "pharmacy", "city": "Bengaluru", "state": "Karnataka", "pincode": "560038"})
            ent2 = ensure_entity(org1["$id"], {"name": "Peenya Vaccine Depot", "entity_type": "vaccine_depot", "city": "Bengaluru", "state": "Karnataka", "pincode": "560058"})
            ent3 = ensure_entity(org2["$id"], {"name": "Andheri Biologics Storage", "entity_type": "cold_storage", "city": "Mumbai", "state": "Maharashtra", "pincode": "400053"})
            ent4 = ensure_entity(org2["$id"], {"name": "Jayanagar Diagnostic Lab", "entity_type": "diagnostic_lab", "city": "Bengaluru", "state": "Karnataka", "pincode": "560041"})

            brg1 = ensure_bridge(ent1, {"name": "Indiranagar Chiller Bridge", "device_uid": "BRG-BLR-01", "hardware_type": "bridge"})
            brg1b = ensure_bridge(ent1, {"name": "Indiranagar Dispatch Bridge", "device_uid": "BRG-BLR-01B", "hardware_type": "bridge-pro"})
            brg2 = ensure_bridge(ent2, {"name": "Peenya Vault Bridge", "device_uid": "BRG-BLR-02", "hardware_type": "bridge"})
            brg3 = ensure_bridge(ent3, {"name": "Andheri Deep-Freeze Bridge", "device_uid": "BRG-BOM-01", "hardware_type": "bridge"})
            brg4 = ensure_bridge(ent4, {"name": "Jayanagar Lab Bridge", "device_uid": "BRG-BLR-03", "hardware_type": "bridge"})

            for brg, b_spec in [
                (brg1, {"name": "Insulin Walk-In #1", "mac_address": "A4:C1:38:10:01:01", "zone_name": "2-8C Vaccine Fridge", "min_temp_c": 2, "max_temp_c": 8, "sample_temp_c": 4.35, "sample_humidity": 54, "sample_rssi": -58}),
                (brg1, {"name": "Biologics Chiller #2", "mac_address": "A4:C1:38:10:01:02", "zone_name": "2-8C Vaccine Fridge", "min_temp_c": 2, "max_temp_c": 8, "sample_temp_c": 5.15, "sample_humidity": 57, "sample_rssi": -64}),
                (brg1, {"name": "OPD Ambient Counter", "mac_address": "A4:C1:38:10:01:03", "zone_name": "15-25C CRT Pharmacy", "min_temp_c": 15, "max_temp_c": 25, "sample_temp_c": 21.6, "sample_humidity": 52, "sample_rssi": -69}),
                (brg1b, {"name": "Cold Box Dispatch #4", "mac_address": "A4:C1:38:10:02:01", "zone_name": "Insulated Van Box", "min_temp_c": 2, "max_temp_c": 8, "sample_temp_c": 3.9, "sample_humidity": 50, "sample_rssi": -55}),
                (brg2, {"name": "Polio Freezer Vault", "mac_address": "A4:C1:38:20:02:01", "zone_name": "-20C Deep Freezer", "min_temp_c": -25, "max_temp_c": -15, "sample_temp_c": -18.4, "sample_humidity": 41, "sample_rssi": -61}),
                (brg3, {"name": "Plasma Bay B", "mac_address": "A4:C1:38:30:03:01", "zone_name": "-20C Deep Freezer", "min_temp_c": -25, "max_temp_c": -15, "sample_temp_c": -17.9, "sample_humidity": 44, "sample_rssi": -66}),
                (brg4, {"name": "Reagent Chiller A", "mac_address": "A4:C1:38:40:04:01", "zone_name": "Cold Storage Chamber", "min_temp_c": 0, "max_temp_c": 4, "sample_temp_c": 5.45, "sample_humidity": 61, "sample_rssi": -60}),
            ]:
                ensure_beacon_and_log(brg, b_spec)

        elif role == ROLE_ADMIN:
            ent = ensure_entity(locked_org_id, {"name": "Demo Pharmacy Hub", "entity_type": "pharmacy", "city": "Bengaluru", "state": "Karnataka", "pincode": "560038"})
            tag = locked_org_id[-4:].upper()
            brg = ensure_bridge(ent, {"name": "Demo Chiller Bridge", "device_uid": f"BRG-DEMO-{tag}", "hardware_type": "bridge"})
            ensure_beacon_and_log(brg, {"name": "Vaccine Chiller #1", "mac_address": f"A4:C1:38:91:{tag[:2]}:01", "zone_name": "2-8C Vaccine Fridge", "min_temp_c": 2, "max_temp_c": 8, "sample_temp_c": 4.4, "sample_humidity": 55, "sample_rssi": -59})
            ensure_beacon_and_log(brg, {"name": "Deep Freezer #2", "mac_address": f"A4:C1:38:91:{tag[:2]}:02", "zone_name": "Deep Freezer", "min_temp_c": -25, "max_temp_c": -15, "sample_temp_c": -13.2, "sample_humidity": 43, "sample_rssi": -63})

        elif role == ROLE_SUPERVISOR:
            ent = _get_row(appwrite_req, endpoint, project_id, database_id, entities_table, locked_entity_id, api_key)
            if not ent:
                return json_res(context, {"error": "Assigned entity not found"}, 404)
            tag = locked_entity_id[-4:].upper()
            brg = ensure_bridge(ent, {"name": "Demo Entity Bridge", "device_uid": f"BRG-ENT-{tag}", "hardware_type": "bridge"})
            ensure_beacon_and_log(brg, {"name": "Entity Chiller #1", "mac_address": f"A4:C1:38:92:{tag[:2]}:01", "zone_name": "Custom Storage Zone", "min_temp_c": 2, "max_temp_c": 8, "sample_temp_c": 4.7, "sample_humidity": 53, "sample_rssi": -60})

        return json_res(context, {"ok": True, "created": created_counts}, 201)

    # --- Team / User Provisioning (Developer / Admin / Supervisor) ---
    if method == "POST" and subpath == "/users":
        if role == ROLE_USER:
            return json_res(context, {"error": "Users cannot create accounts"}, 403)
        u_email = str(body.get("email") or "").strip().lower()[:160]
        u_name = str(body.get("name") or "").strip()[:120]
        u_pass = str(body.get("password") or "")
        u_role = _normalize_role(body.get("role") or ROLE_USER)
        u_org = locked_org_id or str(body.get("org_id") or "").strip()
        u_entity = locked_entity_id or str(body.get("entity_id") or "").strip()

        if not u_email or "@" not in u_email or not u_name or len(u_pass) < 6:
            return json_res(context, {"error": "Valid name, email, and password (min 6 chars) are required"}, 400)

        if role == ROLE_SUPERVISOR:
            if u_role != ROLE_USER:
                return json_res(context, {"error": "Supervisors can only add entity users"}, 403)
            u_org = locked_org_id
            u_entity = locked_entity_id
        elif role == ROLE_ADMIN:
            if u_role == ROLE_DEVELOPER:
                return json_res(context, {"error": "Admins cannot create Developer accounts"}, 403)
            u_org = locked_org_id

        if u_role == ROLE_DEVELOPER:
            u_org = ""
            u_entity = ""
        else:
            if not u_org or not _get_row(appwrite_req, endpoint, project_id, database_id, orgs_table, u_org, api_key):
                return json_res(context, {"error": "Organization is required for org members"}, 400)
            if u_role == ROLE_SUPERVISOR and not u_entity:
                return json_res(context, {"error": "Supervisors must be linked to an Entity"}, 400)
            if u_entity:
                ent_doc = _get_row(appwrite_req, endpoint, project_id, database_id, entities_table, u_entity, api_key)
                if not ent_doc or str(ent_doc.get("org_id") or "") != u_org:
                    return json_res(context, {"error": "Entity does not belong to selected organization"}, 400)
            if u_role == ROLE_ADMIN:
                u_entity = ""

        dup = _list_rows(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            users_table,
            api_key,
            [{"method": "equal", "attribute": "email", "values": [u_email]}, {"method": "limit", "values": [1]}],
        )
        if dup:
            return json_res(context, {"error": "Email already registered"}, 409)

        _, created_user = _create_row(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            users_table,
            {
                "email": u_email,
                "name": u_name,
                "phone": str(body.get("phone") or "").strip()[:24],
                "password_hash": hash_password(u_pass),
                "role": u_role,
                "org_id": u_org,
                "entity_id": u_entity,
                "status": "active",
                "created_at": _utc_now_iso(),
            },
            api_key,
        )
        return json_res(context, {"ok": True, "user": _safe_user(created_user)}, 201)

    # --- Admin/Developer/Supervisor Reset User Password ---
    if method == "POST" and subpath == "/users/reset-password":
        if role == ROLE_USER:
            return json_res(context, {"error": "Forbidden"}, 403)
        target_uid = str(body.get("user_id") or body.get("id") or "").strip()
        new_pw = str(body.get("new_password") or body.get("password") or "")
        if not target_uid or len(new_pw) < 6:
            return json_res(context, {"error": "user_id and new_password (min 6 chars) are required"}, 400)
        target_user = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, target_uid, api_key)
        if not target_user:
            return json_res(context, {"error": "User not found"}, 404)
        target_role = _normalize_role(target_user.get("role"))
        if role != ROLE_DEVELOPER and target_role == ROLE_DEVELOPER:
            return json_res(context, {"error": "Forbidden"}, 403)
        if role == ROLE_SUPERVISOR and target_role != ROLE_USER:
            return json_res(context, {"error": "Supervisors can only reset entity user passwords"}, 403)
        if not _row_in_scope(target_user, scope):
            return json_res(context, {"error": "User belongs to another scope"}, 403)
        _update_row(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            users_table,
            target_uid,
            {"password_hash": hash_password(new_pw)},
            api_key,
        )
        return json_res(context, {"ok": True, "user_id": target_uid})

    # --- Assign / Link Bridge or Beacon to a User ---
    if method == "POST" and subpath in {"/bridges/assign", "/masters/assign"}:
        if role == ROLE_USER:
            return json_res(context, {"error": "Forbidden"}, 403)
        bridge_id = str(body.get("bridge_id") or body.get("master_id") or body.get("id") or "").strip()
        target_uid = str(body.get("user_id") or "").strip()
        if not bridge_id:
            return json_res(context, {"error": "bridge_id is required"}, 400)
        bridge_doc = _get_row(appwrite_req, endpoint, project_id, database_id, masters_table, bridge_id, api_key)
        if not _row_in_scope(bridge_doc, scope):
            return json_res(context, {"error": "Bridge not found or out of scope"}, 404)
        if target_uid:
            u_doc = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, target_uid, api_key)
            if not u_doc:
                return json_res(context, {"error": "Target user not found"}, 404)
            if u_doc.get("org_id") and bridge_doc.get("org_id") and str(u_doc.get("org_id")) != str(bridge_doc.get("org_id")):
                return json_res(context, {"error": "User belongs to another organization"}, 403)
        _, updated = _update_row(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            masters_table,
            bridge_id,
            {"user_id": target_uid},
            api_key,
        )
        return json_res(context, {"ok": True, "bridge": updated, "master": updated})

    if method == "POST" and subpath == "/beacons/assign":
        if role == ROLE_USER:
            return json_res(context, {"error": "Forbidden"}, 403)
        beacon_id = str(body.get("beacon_id") or body.get("id") or "").strip()
        target_uid = str(body.get("user_id") or "").strip()
        if not beacon_id:
            return json_res(context, {"error": "beacon_id is required"}, 400)
        beacon_doc = _get_row(appwrite_req, endpoint, project_id, database_id, beacons_table, beacon_id, api_key)
        if not _row_in_scope(beacon_doc, scope):
            return json_res(context, {"error": "Beacon not found or out of scope"}, 404)
        if target_uid:
            u_doc = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, target_uid, api_key)
            if not u_doc:
                return json_res(context, {"error": "Target user not found"}, 404)
            if u_doc.get("org_id") and beacon_doc.get("org_id") and str(u_doc.get("org_id")) != str(beacon_doc.get("org_id")):
                return json_res(context, {"error": "User belongs to another organization"}, 403)
        _, updated = _update_row(
            appwrite_req,
            endpoint,
            project_id,
            database_id,
            beacons_table,
            beacon_id,
            {"user_id": target_uid},
            api_key,
        )
        return json_res(context, {"ok": True, "beacon": updated})

    # --- Register Organization (Developer only) ---
    if method == "POST" and subpath == "/orgs":
        if role != ROLE_DEVELOPER:
            return json_res(context, {"error": "Only Developer can create organizations"}, 403)
        name = str(body.get("name") or "").strip()[:160]
        if not name:
            return json_res(context, {"error": "Organization name is required"}, 400)
        slug = _slugify(body.get("slug") or name)
        payload = {
            "name": name,
            "slug": slug,
            "plan_tier": str(body.get("plan_tier") or "starter").strip()[:32],
            "billing_state": str(body.get("billing_state") or "").strip()[:80],
            "gstin": str(body.get("gstin") or "").strip().upper()[:24],
            "api_key": str(body.get("api_key") or "").strip()[:96] or f"org_{secrets.token_hex(16)}",
            "contact_email": str(body.get("contact_email") or "").strip()[:160],
            "contact_phone": str(body.get("contact_phone") or "").strip()[:24],
            "status": str(body.get("status") or "active").strip()[:24],
            "created_at": _utc_now_iso(),
        }
        status, row = _create_row(appwrite_req, endpoint, project_id, database_id, orgs_table, payload, api_key)
        return json_res(context, {"ok": True, "org": row}, status)

    # --- Register Entity (Developer or Org Admin) ---
    if method == "POST" and subpath == "/entities":
        if role not in {ROLE_DEVELOPER, ROLE_ADMIN}:
            return json_res(context, {"error": "Only Developer or Org Admin can register entities"}, 403)
        name = str(body.get("name") or "").strip()[:160]
        if not name:
            return json_res(context, {"error": "Entity name is required"}, 400)
        org_id = locked_org_id or str(body.get("org_id") or "").strip()
        if not org_id:
            return json_res(context, {"error": "Organization is required for entity registration"}, 400)
        if not _get_row(appwrite_req, endpoint, project_id, database_id, orgs_table, org_id, api_key):
            return json_res(context, {"error": "Organization not found"}, 404)
        payload = {
            "org_id": org_id,
            "name": name,
            "entity_type": str(body.get("entity_type") or "pharmacy").strip()[:48],
            "city": str(body.get("city") or "").strip()[:80],
            "state": str(body.get("state") or "").strip()[:80],
            "pincode": str(body.get("pincode") or "").strip()[:12],
            "address": str(body.get("address") or "").strip()[:255],
            "contact_name": str(body.get("contact_name") or "").strip()[:120],
            "contact_phone": str(body.get("contact_phone") or "").strip()[:24],
            "license_number": str(body.get("license_number") or "").strip()[:80],
            "status": str(body.get("status") or "active").strip()[:24],
            "created_at": _utc_now_iso(),
        }
        status, row = _create_row(appwrite_req, endpoint, project_id, database_id, entities_table, payload, api_key)
        return json_res(context, {"ok": True, "entity": row}, status)

    # --- Register Bridge Gateway (Developer, Org Admin, or Entity Supervisor) ---
    if method == "POST" and subpath in {"/bridges", "/masters"}:
        if role == ROLE_USER:
            return json_res(context, {"error": "Read-only users cannot register Bridges"}, 403)
        entity_id = locked_entity_id or str(body.get("entity_id") or "").strip()
        name = str(body.get("name") or "").strip()[:120]
        if not entity_id or not name:
            return json_res(context, {"error": "entity_id and bridge name are required"}, 400)
        entity = _get_row(appwrite_req, endpoint, project_id, database_id, entities_table, entity_id, api_key)
        if not entity:
            return json_res(context, {"error": "Entity not found"}, 404)
        if locked_org_id and str(entity.get("org_id") or "") != locked_org_id:
            return json_res(context, {"error": "Entity belongs to another organization"}, 403)
        if locked_entity_id and entity["$id"] != locked_entity_id:
            return json_res(context, {"error": "Supervisors can only register Bridges inside their own Entity"}, 403)

        raw_uid = str(body.get("device_uid") or body.get("bridge_uid") or "").strip().upper()[:64]
        device_uid = raw_uid or f"BRG-{secrets.token_hex(4).upper()}"
        device_secret = str(body.get("device_secret") or "").strip()[:128] or f"mx_{secrets.token_hex(16)}"
        try:
            scan_interval = max(5, min(int(body.get("scan_interval_sec") or 60), 3600))
        except (TypeError, ValueError):
            scan_interval = 60

        assigned_uid = str(body.get("user_id") or "").strip()
        if assigned_uid:
            u_doc = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, assigned_uid, api_key)
            if not u_doc:
                return json_res(context, {"error": "Assigned user not found"}, 404)
            if u_doc.get("org_id") and entity.get("org_id") and str(u_doc.get("org_id")) != str(entity.get("org_id")):
                return json_res(context, {"error": "Assigned user belongs to another organization"}, 403)

        payload = {
            "org_id": entity.get("org_id") or locked_org_id or "",
            "entity_id": entity_id,
            "user_id": assigned_uid,
            "name": name,
            "device_uid": device_uid,
            "hardware_type": str(body.get("hardware_type") or "bridge").strip()[:48],
            "firmware_version": str(body.get("firmware_version") or "1.0.0").strip()[:32],
            "device_secret": device_secret,
            "scan_interval_sec": scan_interval,
            "status": "pending",
            "created_at": _utc_now_iso(),
        }
        status, row = _create_row(appwrite_req, endpoint, project_id, database_id, masters_table, payload, api_key)
        return json_res(context, {"ok": True, "bridge": row, "master": row}, status)

    # --- Register Temperature Beacon (Developer, Org Admin, or Entity Supervisor) ---
    if method == "POST" and subpath == "/beacons":
        if role == ROLE_USER:
            return json_res(context, {"error": "Read-only users cannot register Beacons"}, 403)
        master_id = str(body.get("bridge_id") or body.get("master_id") or "").strip()
        name = str(body.get("name") or "").strip()[:120]
        if not master_id or not name:
            return json_res(context, {"error": "bridge_id and beacon name are required"}, 400)
        master = _get_row(appwrite_req, endpoint, project_id, database_id, masters_table, master_id, api_key)
        if not master:
            return json_res(context, {"error": "Bridge not found"}, 404)
        if locked_org_id and str(master.get("org_id") or "") != locked_org_id:
            return json_res(context, {"error": "Bridge belongs to another organization"}, 403)
        if locked_entity_id and str(master.get("entity_id") or "") != locked_entity_id:
            return json_res(context, {"error": "Bridge belongs to another Entity"}, 403)

        try:
            mac_address = normalize_mac(body.get("mac_address") or body.get("mac"))
        except ValueError as exc:
            return json_res(context, {"error": str(exc)}, 400)

        min_temp_c = float(body.get("min_temp_c")) if body.get("min_temp_c") not in (None, "") else 2.0
        max_temp_c = float(body.get("max_temp_c")) if body.get("max_temp_c") not in (None, "") else 8.0
        if min_temp_c >= max_temp_c:
            return json_res(context, {"error": "min_temp_c must be less than max_temp_c"}, 400)

        assigned_uid = str(body.get("user_id") or master.get("user_id") or "").strip()
        if assigned_uid:
            u_doc = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, assigned_uid, api_key)
            if not u_doc:
                return json_res(context, {"error": "Assigned user not found"}, 404)
            if u_doc.get("org_id") and master.get("org_id") and str(u_doc.get("org_id")) != str(master.get("org_id")):
                return json_res(context, {"error": "Assigned user belongs to another organization"}, 403)

        payload = {
            "org_id": master.get("org_id") or locked_org_id or "",
            "entity_id": master["entity_id"],
            "master_id": master["$id"],
            "user_id": assigned_uid,
            "name": name,
            "mac_address": mac_address,
            "model": str(body.get("model") or "Beacon").strip()[:48],
            "zone_name": str(body.get("zone_name") or "Custom Storage Zone").strip()[:80],
            "min_temp_c": min_temp_c,
            "max_temp_c": max_temp_c,
            "alert_state": "offline",
            "created_at": _utc_now_iso(),
        }
        status, row = _create_row(appwrite_req, endpoint, project_id, database_id, beacons_table, payload, api_key)
        return json_res(context, {"ok": True, "beacon": row}, status)

    # --- Delete routes (supports both DELETE and POST /.../delete) ---
    target_id = str(body.get("id") or query.get("id") or "").strip()
    if (method == "DELETE" and subpath == "/users") or (method == "POST" and subpath == "/users/delete"):
        if role == ROLE_USER:
            return json_res(context, {"error": "Forbidden"}, 403)
        if not target_id or target_id == scope["user_id"]:
            return json_res(context, {"error": "Cannot delete current or missing user"}, 400)
        target_user = _get_row(appwrite_req, endpoint, project_id, database_id, users_table, target_id, api_key)
        if not target_user:
            return json_res(context, {"error": "User not found"}, 404)
        target_role = _normalize_role(target_user.get("role"))
        if role != ROLE_DEVELOPER and target_role == ROLE_DEVELOPER:
            return json_res(context, {"error": "Forbidden"}, 403)
        if role == ROLE_SUPERVISOR and target_role != ROLE_USER:
            return json_res(context, {"error": "Supervisors can only remove entity users"}, 403)
        if not _delete_with_scope(appwrite_req, endpoint, project_id, database_id, users_table, target_id, scope, api_key):
            return json_res(context, {"error": "Forbidden"}, 403)
        return json_res(context, {"ok": True, "deleted": target_id})

    if (method == "DELETE" and subpath == "/orgs") or (method == "POST" and subpath == "/orgs/delete"):
        if role != ROLE_DEVELOPER:
            return json_res(context, {"error": "Only Developer can delete organizations"}, 403)
        if not target_id:
            return json_res(context, {"error": "Missing org id"}, 400)
        _delete_row(appwrite_req, endpoint, project_id, database_id, orgs_table, target_id, api_key)
        return json_res(context, {"ok": True, "deleted": target_id})

    if (method == "DELETE" and subpath == "/entities") or (method == "POST" and subpath == "/entities/delete"):
        if role not in {ROLE_DEVELOPER, ROLE_ADMIN}:
            return json_res(context, {"error": "Forbidden"}, 403)
        if not target_id:
            return json_res(context, {"error": "Missing entity id"}, 400)
        if not _delete_with_scope(appwrite_req, endpoint, project_id, database_id, entities_table, target_id, scope, api_key, entity_attr="$id"):
            return json_res(context, {"error": "Forbidden"}, 403)
        return json_res(context, {"ok": True, "deleted": target_id})

    if (method == "DELETE" and subpath in {"/bridges", "/masters"}) or (method == "POST" and subpath in {"/bridges/delete", "/masters/delete"}):
        if role == ROLE_USER:
            return json_res(context, {"error": "Forbidden"}, 403)
        if not target_id:
            return json_res(context, {"error": "Missing bridge id"}, 400)
        if not _delete_with_scope(appwrite_req, endpoint, project_id, database_id, masters_table, target_id, scope, api_key):
            return json_res(context, {"error": "Forbidden"}, 403)
        return json_res(context, {"ok": True, "deleted": target_id})

    if (method == "DELETE" and subpath == "/beacons") or (method == "POST" and subpath == "/beacons/delete"):
        if role == ROLE_USER:
            return json_res(context, {"error": "Forbidden"}, 403)
        if not target_id:
            return json_res(context, {"error": "Missing beacon id"}, 400)
        if not _delete_with_scope(appwrite_req, endpoint, project_id, database_id, beacons_table, target_id, scope, api_key):
            return json_res(context, {"error": "Forbidden"}, 403)
        return json_res(context, {"ok": True, "deleted": target_id})

    return json_res(context, {"error": f"Not found: {path}"}, 404)
