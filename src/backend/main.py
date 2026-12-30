from datetime import datetime
from email.parser import BytesParser
from email.policy import default as email_policy
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import sys
import traceback
import urllib.error
import urllib.parse
import urllib.request


CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, x-auth-token, x-device-secret, x-read-secret, x-org-key",
}


def _json_res(context, payload: dict, status: int = 200):
    """Return a JSON response with CORS headers."""
    return context.res.json(payload, status, CORS_HEADERS)


BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from coldchain import handle_coldchain_request
SCHEMAS_DIR = BASE_DIR / "schemas"
SAMPLES_DIR = BASE_DIR / "samples"
ISO_DATETIME_RE = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}")
_PUSH_TABLE_READY = False

COLUMN_SPECS = {
    "varchar": ("varchar", ("key", "size", "required", "default", "array", "encrypt")),
    "string": ("string", ("key", "size", "required", "default", "array", "encrypt")),
    "text": ("text", ("key", "required", "default", "array", "encrypt")),
    "mediumtext": ("mediumtext", ("key", "required", "default", "array", "encrypt")),
    "longtext": ("longtext", ("key", "required", "default", "array", "encrypt")),
    "integer": ("integer", ("key", "required", "min", "max", "default", "array")),
    "float": ("float", ("key", "required", "min", "max", "default", "array")),
    "double": ("float", ("key", "required", "min", "max", "default", "array")),
    "boolean": ("boolean", ("key", "required", "default", "array")),
    "datetime": ("datetime", ("key", "required", "default", "array")),
}


def _get_env(name: str, *fallbacks: str) -> str:
    """Return the first non-empty environment variable among name and fallbacks."""
    for key in (name, *fallbacks):
        value = os.environ.get(key)
        if value:
            return value
    raise RuntimeError(f"Missing required environment variable: {name}")


def _parse_json_body(req, allow_empty: bool = False):
    """Safely extract parsed JSON from Appwrite's request object."""
    try:
        body_json = getattr(req, "body_json", None)
    except Exception:
        body_json = None

    if body_json is not None:
        return body_json

    raw_body = getattr(req, "body_text", None)
    if raw_body is None:
        raw_body = getattr(req, "body", None)

    if isinstance(raw_body, (dict, list)):
        return raw_body

    if not raw_body or not str(raw_body).strip():
        return {} if allow_empty else json.loads("{}")

    return json.loads(raw_body)


def _extract_uploaded_json(req, req_headers: dict):
    """Parse JSON from either a standard JSON request body or a multipart/form-data file upload."""
    content_type = req_headers.get("content-type", "")
    if "multipart/form-data" not in content_type.lower():
        return _parse_json_body(req, allow_empty=False), "request_body"

    raw_bytes = getattr(req, "body_binary", None)
    if raw_bytes is None:
        raw_text = getattr(req, "body_text", None)
        if raw_text is None:
            raw_text = getattr(req, "body", None) or ""
        raw_bytes = raw_text.encode("utf-8") if isinstance(raw_text, str) else bytes(raw_text)

    header_bytes = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("utf-8")
    message = BytesParser(policy=email_policy).parsebytes(header_bytes + raw_bytes)
    if not message.is_multipart():
        raise ValueError("Invalid multipart/form-data payload")

    selected_part = None
    for part in message.iter_parts():
        if part.get_param("name", header="content-disposition") == "file" or part.get_filename():
            selected_part = part
            break

    if selected_part is None:
        raise ValueError("Multipart upload missing a JSON file field")

    payload_bytes = selected_part.get_payload(decode=True) or b""
    filename = selected_part.get_filename() or "uploaded.json"
    return json.loads(payload_bytes.decode("utf-8")), Path(filename).name


def _appwrite_request(method: str, url: str, project_id: str, api_key: str, payload: dict | None = None):
    """Send a JSON request to Appwrite and return (status_code, parsed_body)."""
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "X-Appwrite-Project": project_id,
        "X-Appwrite-Key": api_key,
    }
    if data is not None:
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=5) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
        parsed = json.loads(raw) if raw else {}
        return resp.status, parsed


def _resolve_repo_json_file(entry: str, search_dirs: tuple[Path, ...]) -> Path:
    """Resolve a JSON filename strictly inside allowed repository directories."""
    filename = Path(str(entry)).name
    if not filename.endswith(".json"):
        filename = f"{filename}.json"

    for directory in search_dirs:
        if not directory.is_dir():
            continue
        candidate = (directory / filename).resolve()
        if candidate.parent == directory.resolve() and candidate.is_file():
            return candidate

    raise ValueError(f"Unknown JSON file: {entry}")


def _load_schema_columns(requested_files: list | None = None) -> list[tuple[str, dict]]:
    """Load explicit column definitions from JSON files in SCHEMAS_DIR."""
    if not SCHEMAS_DIR.is_dir():
        raise RuntimeError(f"Schemas directory not found: {SCHEMAS_DIR}")

    if requested_files is not None:
        if not isinstance(requested_files, list) or not requested_files:
            raise ValueError("'files' must be a non-empty list of schema filenames")
        schema_paths = [_resolve_repo_json_file(entry, (SCHEMAS_DIR,)) for entry in requested_files]
    else:
        schema_paths = sorted(SCHEMAS_DIR.glob("*.json"))

    if not schema_paths:
        raise RuntimeError("No schema JSON files found")

    columns: list[tuple[str, dict]] = []
    for path in schema_paths:
        schema = json.loads(path.read_text(encoding="utf-8"))
        file_cols = schema.get("columns")
        if not isinstance(file_cols, list):
            raise ValueError(f"Schema file {path.name} must contain a 'columns' array")
        for col in file_cols:
            columns.append((path.name, col))
    return columns


def _is_iso_datetime(value: str) -> bool:
    """Return True if value looks like an ISO-8601 timestamp string."""
    if len(value) > 64 or not ISO_DATETIME_RE.match(value):
        return False
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
        return True
    except ValueError:
        return False


def _infer_primitive_spec(key: str, value) -> dict:
    """Infer an Appwrite TablesDB column definition from a single JSON value."""
    if value is None:
        return {"key": key, "type": "varchar", "size": 255, "required": False, "_nullable": True}
    if isinstance(value, bool):
        return {"key": key, "type": "boolean", "required": False}
    if isinstance(value, int):
        return {"key": key, "type": "integer", "required": False}
    if isinstance(value, float):
        return {"key": key, "type": "float", "required": False}
    if isinstance(value, str):
        if _is_iso_datetime(value):
            return {"key": key, "type": "datetime", "required": False}
        if len(value) > 255:
            return {"key": key, "type": "text", "required": False}
        return {"key": key, "type": "varchar", "size": max(255, min(len(value) * 2, 16384)), "required": False}
    if isinstance(value, dict):
        return {"key": key, "type": "text", "required": False}
    if isinstance(value, list):
        if not value:
            return {"key": key, "type": "text", "required": False}
        elem_specs = [_infer_primitive_spec(key, item) for item in value]
        if any(s.get("array") or s["type"] == "text" for s in elem_specs):
            return {"key": key, "type": "text", "required": False}
        elem_types = {s["type"] for s in elem_specs if not s.get("_nullable")}
        if not elem_types:
            return {"key": key, "type": "varchar", "size": 255, "required": False, "array": True}
        if elem_types <= {"integer", "float"}:
            merged_type = "float" if "float" in elem_types else "integer"
            return {"key": key, "type": merged_type, "required": False, "array": True}
        if len(elem_types) == 1:
            spec = dict(next(s for s in elem_specs if not s.get("_nullable")))
            if spec["type"] == "varchar":
                spec["size"] = max(s.get("size", 255) for s in elem_specs)
            spec["array"] = True
            return spec
        return {"key": key, "type": "text", "required": False}

    return {"key": key, "type": "varchar", "size": 255, "required": False}


def _merge_inferred_specs(first: dict, second: dict) -> dict:
    """Combine inferred column definitions across multiple sample JSON objects."""
    if first.get("_nullable"):
        return second
    if second.get("_nullable"):
        return first
    if first["type"] == second["type"]:
        merged = dict(first)
        if "size" in merged and "size" in second:
            merged["size"] = max(merged["size"], second["size"])
        if first.get("array") != second.get("array"):
            return {"key": first["key"], "type": "text", "required": False}
        return merged
    if {first["type"], second["type"]} == {"integer", "float"} and first.get("array") == second.get("array"):
        merged = {"key": first["key"], "type": "float", "required": False}
        if first.get("array"):
            merged["array"] = True
        return merged
    if {first["type"], second["type"]} <= {"varchar", "text"}:
        return {"key": first["key"], "type": "text", "required": False}
    return {"key": first["key"], "type": "text", "required": False}


def _columns_from_json_payload(payload, source: str) -> list[tuple[str, dict]]:
    """Extract explicit columns or infer columns from a sample JSON object/array."""
    if isinstance(payload, dict) and isinstance(payload.get("columns"), list):
        return [(source, col) for col in payload["columns"]]

    if isinstance(payload, dict):
        records = [payload]
    elif isinstance(payload, list) and payload and all(isinstance(item, dict) for item in payload):
        records = payload
    else:
        raise ValueError("JSON payload must be an object, a non-empty list of objects, or contain a 'columns' array")

    inferred: dict[str, dict] = {}
    for record in records:
        for raw_key, value in record.items():
            key = str(raw_key).strip()
            if not key or key.startswith("$"):
                continue
            spec = _infer_primitive_spec(key, value)
            inferred[key] = _merge_inferred_specs(inferred[key], spec) if key in inferred else spec

    if not inferred:
        raise ValueError("No valid fields found in JSON payload")

    entries = []
    for spec in inferred.values():
        spec.pop("_nullable", None)
        entries.append((source, spec))
    return entries


def _build_column_payload(col: dict) -> tuple[str, dict]:
    """Validate a column definition and return (endpoint_segment, request_payload)."""
    if not isinstance(col, dict):
        raise ValueError("Each column definition must be a JSON object")

    col_key = col.get("key")
    col_type = str(col.get("type", "")).lower()
    if not col_key:
        raise ValueError("Column definition missing 'key'")
    if col_type not in COLUMN_SPECS:
        raise ValueError(f"Unsupported column type '{col_type}' for key '{col_key}'")

    endpoint_segment, allowed_fields = COLUMN_SPECS[col_type]
    payload = {"required": bool(col.get("required", False))}
    for field in allowed_fields:
        if field == "required":
            continue
        if field in col and col[field] is not None:
            payload[field] = col[field]

    if payload["required"]:
        payload.pop("default", None)

    return endpoint_segment, payload


def _fetch_existing_keys(base_url: str, project_id: str, api_key: str) -> set[str]:
    """Fetch existing column keys if readable; return empty set if listing isn't permitted."""
    try:
        _, data = _appwrite_request("GET", f"{base_url}/columns", project_id, api_key)
        cols = data.get("columns") or data.get("attributes") or []
        return {c.get("key") for c in cols if isinstance(c, dict) and c.get("key")}
    except urllib.error.HTTPError:
        return set()


def _provision_columns(
    context,
    column_entries: list[tuple[str, dict]],
    endpoint: str,
    project_id: str,
    database_id: str,
    table_id: str,
    api_key: str,
):
    """Create missing columns in Appwrite TablesDB and return (response_dict, http_status)."""
    base_url = f"{endpoint}/tablesdb/{database_id}/tables/{table_id}"
    existing_keys = _fetch_existing_keys(base_url, project_id, api_key)

    created = []
    skipped = []
    failed = []

    for source, col in column_entries:
        try:
            endpoint_segment, col_payload = _build_column_payload(col)
        except ValueError as exc:
            failed.append({"source": source, "key": col.get("key") if isinstance(col, dict) else None, "error": str(exc)})
            continue

        col_key = col_payload["key"]
        if col_key in existing_keys:
            skipped.append({"source": source, "key": col_key, "reason": "already_exists"})
            continue

        col_url = f"{base_url}/columns/{endpoint_segment}"
        try:
            status, _ = _appwrite_request("POST", col_url, project_id, api_key, col_payload)
            existing_keys.add(col_key)
            created.append({"source": source, "key": col_key, "type": endpoint_segment, "status": status})
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="replace")
            if exc.code == 409:
                existing_keys.add(col_key)
                skipped.append({"source": source, "key": col_key, "reason": "already_exists"})
            else:
                if hasattr(context, "error"):
                    context.error(f"Column '{col_key}' HTTP {exc.code}: {err_body}")
                failed.append({"source": source, "key": col_key, "status": exc.code, "error": err_body})
        except urllib.error.URLError as exc:
            failed.append({"source": source, "key": col_key, "status": 502, "error": str(exc.reason)})

    result = {
        "ok": len(failed) == 0,
        "table_id": table_id,
        "created": created,
        "skipped": skipped,
        "failed": failed,
    }
    if failed and not created and not skipped:
        return result, failed[0].get("status", 500)
    if failed:
        return result, 207
    return result, 201 if created else 200


def _handle_schema_sync(context, body: dict, endpoint: str, project_id: str, database_id: str, table_id: str, api_key: str):
    """Create all missing LD2450 columns on the target Appwrite table from schema JSON files."""
    requested_files = body.get("files") if isinstance(body, dict) else None
    inline_columns = body.get("columns") if isinstance(body, dict) else None

    try:
        if inline_columns is not None:
            if not isinstance(inline_columns, list):
                raise ValueError("'columns' must be a JSON array")
            column_entries = [("inline", col) for col in inline_columns]
        else:
            column_entries = _load_schema_columns(requested_files)
    except ValueError as exc:
        return _json_res(context, {"error": str(exc)}, 400)

    result, status = _provision_columns(context, column_entries, endpoint, project_id, database_id, table_id, api_key)
    return _json_res(context, result, status)


def _handle_columns_from_json(context, req_headers: dict, endpoint: str, project_id: str, database_id: str, table_id: str, api_key: str):
    """Create columns from an uploaded JSON file, raw JSON sample/schema payload, or repo JSON file."""
    try:
        payload, source = _extract_uploaded_json(context.req, req_headers)
        if isinstance(payload, dict) and set(payload.keys()) == {"file"} and isinstance(payload["file"], str):
            file_path = _resolve_repo_json_file(payload["file"], (SCHEMAS_DIR, SAMPLES_DIR))
            source = file_path.name
            payload = json.loads(file_path.read_text(encoding="utf-8"))
        column_entries = _columns_from_json_payload(payload, source)
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        return _json_res(context, {"error": f"Invalid JSON input: {exc}"}, 400)

    result, status = _provision_columns(context, column_entries, endpoint, project_id, database_id, table_id, api_key)
    return _json_res(context, result, status)


def _handle_list_rows(context, req_headers: dict, endpoint: str, project_id: str, database_id: str, table_id: str, api_key: str):
    """Fetch recent LD2450 rows from Appwrite TablesDB for the radar UI."""
    read_secret = os.environ.get("READ_SECRET")
    if read_secret:
        provided = req_headers.get("x-read-secret") or req_headers.get("x-device-secret", "")
        if not hmac.compare_digest(provided, read_secret):
            return _json_res(context, {"error": "Unauthorized"}, 401)

    query = getattr(context.req, "query", None) or {}
    try:
        limit = int(query.get("limit", 25))
    except (TypeError, ValueError):
        limit = 25
    limit = max(1, min(limit, 100))

    queries = [
        json.dumps({"method": "orderDesc", "attribute": "$updatedAt"}),
        json.dumps({"method": "limit", "values": [limit]}),
    ]
    device_id = query.get("device_id")
    if device_id:
        queries.append(json.dumps({"method": "equal", "attribute": "device_id", "values": [str(device_id)]}))

    qs = urllib.parse.urlencode([("queries[]", q) for q in queries])
    url = f"{endpoint}/tablesdb/{database_id}/tables/{table_id}/rows?{qs}"

    try:
        status, data = _appwrite_request("GET", url, project_id, api_key)
        rows = data.get("rows") or []
        return _json_res(context, {"ok": True, "total": data.get("total", len(rows)), "rows": rows}, status)
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        if hasattr(context, "error"):
            context.error(f"Appwrite GET HTTP {exc.code}: {err_body}")
        return _json_res(context, {"error": err_body}, exc.code)
    except urllib.error.URLError as exc:
        if hasattr(context, "error"):
            context.error(f"Appwrite connection error: {exc.reason}")
        return _json_res(context, {"error": f"Upstream connection error: {exc.reason}"}, 502)


def _sanitize_row_id(raw_id: str) -> str:
    """Normalize a device_id into a valid Appwrite rowId (1..36 safe chars)."""
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", str(raw_id or "").strip())
    cleaned = cleaned.lstrip("._-")[:36]
    return cleaned or "radar_1"


def _handle_ingest(context, body: dict, endpoint: str, project_id: str, database_id: str, table_id: str, api_key: str):
    """Upsert the latest LD2450 snapshot per device_id (or insert if ?mode=insert)."""
    query = getattr(context.req, "query", None) or {}
    insert_mode = str(query.get("mode", "")).lower() == "insert" or os.environ.get("UPSERT_BY_DEVICE", "true").lower() == "false"

    try:
        if insert_mode:
            url = f"{endpoint}/tablesdb/{database_id}/tables/{table_id}/rows"
            status, _ = _appwrite_request(
                "POST",
                url,
                project_id,
                api_key,
                {"rowId": "unique()", "data": body},
            )
            return _json_res(context, {"ok": True, "mode": "insert"}, status)

        row_id = _sanitize_row_id(body.get("device_id", "radar_1"))
        url = f"{endpoint}/tablesdb/{database_id}/tables/{table_id}/rows/{urllib.parse.quote(row_id, safe='')}"
        status, _ = _appwrite_request(
            "PUT",
            url,
            project_id,
            api_key,
            {"data": body},
        )
        return _json_res(context, {"ok": True, "mode": "upsert", "row_id": row_id}, status)
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        if hasattr(context, "error"):
            context.error(f"Appwrite HTTP {exc.code}: {err_body}")
        return _json_res(context, {"error": err_body}, exc.code)
    except urllib.error.URLError as exc:
        if hasattr(context, "error"):
            context.error(f"Appwrite connection error: {exc.reason}")
        return _json_res(context, {"error": f"Upstream connection error: {exc.reason}"}, 502)


def _push_row_id(sub_endpoint: str) -> str:
    """Return a deterministic <=36 char rowId for a Web Push endpoint."""
    return "push_" + hashlib.sha256(sub_endpoint.encode("utf-8")).hexdigest()[:30]


def _ensure_push_table(endpoint: str, project_id: str, database_id: str, push_table_id: str, api_key: str):
    """Ensure the push subscriptions table and columns exist in Appwrite TablesDB."""
    global _PUSH_TABLE_READY
    if _PUSH_TABLE_READY:
        return

    table_url = f"{endpoint}/tablesdb/{database_id}/tables/{urllib.parse.quote(push_table_id, safe='')}"
    try:
        _appwrite_request("GET", table_url, project_id, api_key)
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            # API key only has rows.* scopes; assume push_subscriptions was created manually.
            _PUSH_TABLE_READY = True
            return
        if exc.code != 404:
            raise
        tables_url = f"{endpoint}/tablesdb/{database_id}/tables"
        try:
            _appwrite_request(
                "POST",
                tables_url,
                project_id,
                api_key,
                {"tableId": push_table_id, "name": "Push Subscriptions"},
            )
        except urllib.error.HTTPError as create_exc:
            if create_exc.code != 409:
                raise

    push_cols = [
        ("push", {"key": "device_id", "type": "varchar", "size": 64, "required": False}),
        ("push", {"key": "endpoint", "type": "text", "required": False}),
        ("push", {"key": "subscription", "type": "text", "required": False}),
    ]
    res, status = _provision_columns(None, push_cols, endpoint, project_id, database_id, push_table_id, api_key)
    if status in (401, 403):
        _PUSH_TABLE_READY = True
        return
    if status >= 400 and res.get("failed"):
        raise RuntimeError(f"Failed to provision push table columns: {res['failed']}")
    _PUSH_TABLE_READY = True


def _handle_push_vapid_public_key(context):
    """Return the public VAPID key used by browser PushManager.subscribe()."""
    public_key = os.environ.get("VAPID_PUBLIC_KEY", "").strip()
    if not public_key:
        return _json_res(context, {"ok": False, "error": "VAPID_PUBLIC_KEY not configured on server"}, 501)
    return _json_res(context, {"ok": True, "publicKey": public_key})


def _handle_push_subscribe(
    context,
    body: dict,
    endpoint: str,
    project_id: str,
    database_id: str,
    push_table_id: str,
    api_key: str,
):
    """Save or update a browser Web Push subscription in Appwrite TablesDB."""
    sub = body.get("subscription") if isinstance(body.get("subscription"), dict) else body
    sub_endpoint = str(sub.get("endpoint") or "").strip() if isinstance(sub, dict) else ""
    keys = sub.get("keys") if isinstance(sub, dict) else None
    if (
        not sub_endpoint.startswith("https://")
        or not isinstance(keys, dict)
        or not keys.get("p256dh")
        or not keys.get("auth")
    ):
        return _json_res(context, {"error": "Invalid Web Push subscription payload"}, 400)

    device_id = str(body.get("device_id") or "radar_1").strip()[:64] or "radar_1"
    _ensure_push_table(endpoint, project_id, database_id, push_table_id, api_key)

    row_id = _push_row_id(sub_endpoint)
    row_url = (
        f"{endpoint}/tablesdb/{database_id}/tables/"
        f"{urllib.parse.quote(push_table_id, safe='')}/rows/{row_id}"
    )
    status, _ = _appwrite_request(
        "PUT",
        row_url,
        project_id,
        api_key,
        {
            "data": {
                "device_id": device_id,
                "endpoint": sub_endpoint,
                "subscription": json.dumps(sub),
            }
        },
    )
    return _json_res(context, {"ok": True, "row_id": row_id, "device_id": device_id}, status)


def _handle_push_unsubscribe(
    context,
    body: dict,
    endpoint: str,
    project_id: str,
    database_id: str,
    push_table_id: str,
    api_key: str,
):
    """Remove a browser Web Push subscription from Appwrite TablesDB."""
    sub = body.get("subscription") if isinstance(body.get("subscription"), dict) else {}
    sub_endpoint = str(body.get("endpoint") or sub.get("endpoint") or "").strip()
    if not sub_endpoint:
        return _json_res(context, {"error": "Missing subscription endpoint"}, 400)

    row_id = _push_row_id(sub_endpoint)
    row_url = (
        f"{endpoint}/tablesdb/{database_id}/tables/"
        f"{urllib.parse.quote(push_table_id, safe='')}/rows/{row_id}"
    )
    try:
        _appwrite_request("DELETE", row_url, project_id, api_key)
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            raise
    return _json_res(context, {"ok": True})


def _handle_push_send(
    context,
    body: dict,
    endpoint: str,
    project_id: str,
    database_id: str,
    push_table_id: str,
    api_key: str,
):
    """Send Web Push (VAPID) alerts to subscribed clients for a device event."""
    try:
        from pywebpush import WebPushException, webpush
    except ImportError as exc:
        return _json_res(context, {"error": f"pywebpush not installed: {exc}"}, 500)

    vapid_private = _get_env("VAPID_PRIVATE_KEY").strip()
    vapid_subject = os.environ.get("VAPID_SUBJECT", "mailto:alerts@monitorx.app").strip() or "mailto:alerts@monitorx.app"

    device_id = str(body.get("device_id") or "radar_1").strip()[:64] or "radar_1"
    event_name = str(body.get("event") or "entered").strip()
    target_count = int(body.get("target_count") or 1)
    dist_m = float(body.get("distance_mm") or 0) / 1000.0
    x_mm = int(body.get("x_mm") or 0)
    y_mm = int(body.get("y_mm") or 0)

    default_title = (
        f"{target_count} people in proximity"
        if event_name == "entered" and target_count > 1
        else "New person in proximity"
    )
    default_body = (
        f"{target_count} people in range · Closest at {dist_m:.2f} m"
        if target_count > 1
        else f"{dist_m:.2f} m away · X: {x_mm} mm, Y: {y_mm} mm"
    )
    push_payload = json.dumps(
        {
            "title": str(body.get("title") or default_title),
            "body": str(body.get("body") or default_body),
            "tag": "monitorx-presence",
            "device_id": device_id,
            "event": event_name,
            "url": "./?tab=photos",
        }
    )

    _ensure_push_table(endpoint, project_id, database_id, push_table_id, api_key)
    queries = [
        json.dumps({"method": "equal", "attribute": "device_id", "values": [device_id]}),
        json.dumps({"method": "limit", "values": [100]}),
    ]
    qs = urllib.parse.urlencode([("queries[]", q) for q in queries])
    list_url = (
        f"{endpoint}/tablesdb/{database_id}/tables/"
        f"{urllib.parse.quote(push_table_id, safe='')}/rows?{qs}"
    )
    _, data = _appwrite_request("GET", list_url, project_id, api_key)
    rows = data.get("rows") or []

    sent = 0
    removed = 0
    failed = 0

    for row in rows:
        raw_sub = row.get("subscription")
        row_id = row.get("$id")
        if not raw_sub:
            continue
        try:
            sub_info = json.loads(raw_sub) if isinstance(raw_sub, str) else raw_sub
            webpush(
                subscription_info=sub_info,
                data=push_payload,
                vapid_private_key=vapid_private,
                vapid_claims={"sub": vapid_subject},
                ttl=60,
            )
            sent += 1
        except WebPushException as exc:
            status_code = getattr(getattr(exc, "response", None), "status_code", None)
            if status_code in (404, 410) and row_id:
                del_url = (
                    f"{endpoint}/tablesdb/{database_id}/tables/"
                    f"{urllib.parse.quote(push_table_id, safe='')}/rows/{urllib.parse.quote(row_id, safe='')}"
                )
                try:
                    _appwrite_request("DELETE", del_url, project_id, api_key)
                    removed += 1
                except urllib.error.HTTPError:
                    pass
            else:
                failed += 1
                if hasattr(context, "error"):
                    context.error(f"WebPush failed ({status_code}): {exc}")
        except Exception as exc:
            failed += 1
            if hasattr(context, "error"):
                context.error(f"WebPush error: {exc}")

    return _json_res(context, {"ok": True, "sent": sent, "removed": removed, "failed": failed})


def main(context):
    """Route authenticated ESP32 ingestion, schema sync, JSON-to-columns, and UI read requests."""
    try:
        req_headers = {
            str(k).lower(): str(v)
            for k, v in (getattr(context.req, "headers", None) or {}).items()
        }
        method = (getattr(context.req, "method", None) or "POST").upper()
        path = (getattr(context.req, "path", None) or "/").rstrip("/") or "/"

        if method == "OPTIONS":
            return context.res.text("", 204, CORS_HEADERS)

        endpoint = _get_env("APPWRITE_ENDPOINT", "APPWRITE_FUNCTION_API_ENDPOINT").rstrip("/")
        project_id = _get_env("APPWRITE_PROJECT_ID", "APPWRITE_FUNCTION_PROJECT_ID")
        database_id = _get_env("APPWRITE_DATABASE_ID")
        table_id = _get_env("APPWRITE_TABLE_ID", "APPWRITE_COLLECTION_ID")
        api_key = os.environ.get("APPWRITE_API_KEY") or req_headers.get("x-appwrite-key")
        if not api_key:
            return _json_res(
                context,
                {"error": "Missing Appwrite API key: enable scopes or set APPWRITE_API_KEY"},
                500,
            )

        coldchain_res = handle_coldchain_request(
            context=context,
            method=method,
            path=path,
            req_headers=req_headers,
            parse_json_body=_parse_json_body,
            json_res=_json_res,
            appwrite_req=_appwrite_request,
            provision_cols=_provision_columns,
            schemas_dir=SCHEMAS_DIR,
            endpoint=endpoint,
            project_id=project_id,
            database_id=database_id,
            api_key=api_key,
        )
        if coldchain_res is not None:
            return coldchain_res

        if method == "GET":
            if path == "/push/vapid-public-key":
                return _handle_push_vapid_public_key(context)
            if path in {"/rows", "/telemetry", "/"}:
                return _handle_list_rows(context, req_headers, endpoint, project_id, database_id, table_id, api_key)
            return _json_res(context, {"error": f"Not found: {path}"}, 404)

        push_table_id = os.environ.get("APPWRITE_PUSH_TABLE_ID", "push_subscriptions").strip() or "push_subscriptions"

        if method == "POST" and path in {"/push/subscribe", "/push/unsubscribe"}:
            try:
                body = _parse_json_body(context.req, allow_empty=False)
            except (ValueError, TypeError, json.JSONDecodeError):
                return _json_res(context, {"error": "Invalid JSON"}, 400)
            if not isinstance(body, dict):
                return _json_res(context, {"error": "JSON body must be an object"}, 400)
            if path == "/push/subscribe":
                return _handle_push_subscribe(context, body, endpoint, project_id, database_id, push_table_id, api_key)
            return _handle_push_unsubscribe(context, body, endpoint, project_id, database_id, push_table_id, api_key)

        device_secret = _get_env("DEVICE_SECRET")
        provided_secret = req_headers.get("x-device-secret", "")
        if not hmac.compare_digest(provided_secret, device_secret):
            return _json_res(context, {"error": "Unauthorized"}, 401)

        if method != "POST":
            return _json_res(context, {"error": "Method not allowed"}, 405)

        if path in {"/columns/from-json", "/schema/from-json"}:
            return _handle_columns_from_json(context, req_headers, endpoint, project_id, database_id, table_id, api_key)

        is_schema_sync = path in {"/schema/sync", "/columns/sync"}
        is_push_send = path == "/push/send"
        if not is_schema_sync and not is_push_send and path not in {"/", "/ingest", "/rows"}:
            return _json_res(context, {"error": f"Not found: {path}"}, 404)

        try:
            body = _parse_json_body(context.req, allow_empty=is_schema_sync)
        except (ValueError, TypeError, json.JSONDecodeError):
            return _json_res(context, {"error": "Invalid JSON"}, 400)

        if not isinstance(body, dict):
            return _json_res(context, {"error": "JSON body must be an object"}, 400)

        if is_push_send:
            return _handle_push_send(context, body, endpoint, project_id, database_id, push_table_id, api_key)

        if is_schema_sync:
            return _handle_schema_sync(context, body, endpoint, project_id, database_id, table_id, api_key)

        return _handle_ingest(context, body, endpoint, project_id, database_id, table_id, api_key)

    except RuntimeError as exc:
        if hasattr(context, "error"):
            context.error(str(exc))
        return _json_res(context, {"error": str(exc)}, 500)
    except Exception as exc:
        if hasattr(context, "error"):
            context.error(traceback.format_exc())
        return _json_res(context, {"error": f"Unhandled error: {exc}"}, 500)
