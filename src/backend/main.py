import hmac
import json
import os
from pathlib import Path
import traceback
import urllib.error
import urllib.request


SCHEMAS_DIR = Path(__file__).resolve().parent / "schemas"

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
    """Safely extract a JSON object from Appwrite's request object."""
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


def _load_schema_columns(requested_files: list | None = None) -> list[tuple[str, dict]]:
    """Load column definitions from JSON files in SCHEMAS_DIR."""
    if not SCHEMAS_DIR.is_dir():
        raise RuntimeError(f"Schemas directory not found: {SCHEMAS_DIR}")

    if requested_files is not None:
        if not isinstance(requested_files, list) or not requested_files:
            raise ValueError("'files' must be a non-empty list of schema filenames")
        schema_paths = []
        for entry in requested_files:
            filename = Path(str(entry)).name
            if not filename.endswith(".json"):
                filename = f"{filename}.json"
            path = (SCHEMAS_DIR / filename).resolve()
            if path.parent != SCHEMAS_DIR.resolve() or not path.is_file():
                raise ValueError(f"Unknown schema file: {entry}")
            schema_paths.append(path)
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
        return context.res.json({"error": str(exc)}, 400)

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
        return context.res.json(result, failed[0].get("status", 500))
    if failed:
        return context.res.json(result, 207)
    return context.res.json(result, 201 if created else 200)


def _handle_ingest(context, body: dict, endpoint: str, project_id: str, database_id: str, table_id: str, api_key: str):
    """Forward an LD2450 telemetry JSON object to Appwrite TablesDB rows."""
    url = f"{endpoint}/tablesdb/{database_id}/tables/{table_id}/rows"
    try:
        status, _ = _appwrite_request(
            "POST",
            url,
            project_id,
            api_key,
            {"rowId": "unique()", "data": body},
        )
        return context.res.json({"ok": True}, status)
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        if hasattr(context, "error"):
            context.error(f"Appwrite HTTP {exc.code}: {err_body}")
        return context.res.json({"error": err_body}, exc.code)
    except urllib.error.URLError as exc:
        if hasattr(context, "error"):
            context.error(f"Appwrite connection error: {exc.reason}")
        return context.res.json({"error": f"Upstream connection error: {exc.reason}"}, 502)


def main(context):
    """Route authenticated ESP32 ingestion and LD2450 schema sync requests."""
    try:
        req_headers = {
            str(k).lower(): str(v)
            for k, v in (getattr(context.req, "headers", None) or {}).items()
        }
        device_secret = _get_env("DEVICE_SECRET")
        provided_secret = req_headers.get("x-device-secret", "")
        if not hmac.compare_digest(provided_secret, device_secret):
            return context.res.json({"error": "Unauthorized"}, 401)

        method = getattr(context.req, "method", None)
        if method and method.upper() != "POST":
            return context.res.json({"error": "Method not allowed"}, 405)

        path = (getattr(context.req, "path", None) or "/").rstrip("/") or "/"
        is_schema_sync = path in {"/schema/sync", "/columns/sync"}

        try:
            body = _parse_json_body(context.req, allow_empty=is_schema_sync)
        except (ValueError, TypeError, json.JSONDecodeError):
            return context.res.json({"error": "Invalid JSON"}, 400)

        if not isinstance(body, dict):
            return context.res.json({"error": "JSON body must be an object"}, 400)

        endpoint = _get_env("APPWRITE_ENDPOINT", "APPWRITE_FUNCTION_API_ENDPOINT").rstrip("/")
        project_id = _get_env("APPWRITE_PROJECT_ID", "APPWRITE_FUNCTION_PROJECT_ID")
        database_id = _get_env("APPWRITE_DATABASE_ID")
        table_id = _get_env("APPWRITE_TABLE_ID", "APPWRITE_COLLECTION_ID")
        api_key = os.environ.get("APPWRITE_API_KEY") or req_headers.get("x-appwrite-key")
        if not api_key:
            return context.res.json(
                {"error": "Missing Appwrite API key: enable scopes or set APPWRITE_API_KEY"},
                500,
            )

        if is_schema_sync:
            return _handle_schema_sync(context, body, endpoint, project_id, database_id, table_id, api_key)

        if path in {"/", "/ingest", "/rows"}:
            return _handle_ingest(context, body, endpoint, project_id, database_id, table_id, api_key)

        return context.res.json({"error": f"Not found: {path}"}, 404)

    except RuntimeError as exc:
        if hasattr(context, "error"):
            context.error(str(exc))
        return context.res.json({"error": str(exc)}, 500)
    except Exception as exc:
        if hasattr(context, "error"):
            context.error(traceback.format_exc())
        return context.res.json({"error": f"Unhandled error: {exc}"}, 500)
