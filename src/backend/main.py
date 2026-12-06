import hmac
import json
import os
import urllib.error
import urllib.request


def _get_env(name: str, *fallbacks: str) -> str:
    """Return the first non-empty environment variable among name and fallbacks."""
    for key in (name, *fallbacks):
        value = os.environ.get(key)
        if value:
            return value
    raise RuntimeError(f"Missing required environment variable: {name}")


def main(context):
    """Validate ESP32 device secret and forward JSON payloads to Appwrite TablesDB."""
    req_headers = {k.lower(): v for k, v in (context.req.headers or {}).items()}
    device_secret = _get_env("DEVICE_SECRET")
    provided_secret = req_headers.get("x-device-secret", "")
    if not hmac.compare_digest(provided_secret, device_secret):
        return context.res.json({"error": "Unauthorized"}, 401)

    if context.req.method and context.req.method.upper() != "POST":
        return context.res.json({"error": "Method not allowed"}, 405)

    body = getattr(context.req, "body_json", None)
    if body is None:
        raw_body = getattr(context.req, "body", None) or "{}"
        try:
            body = json.loads(raw_body)
        except json.JSONDecodeError:
            return context.res.json({"error": "Invalid JSON"}, 400)

    if not isinstance(body, dict):
        return context.res.json({"error": "JSON body must be an object"}, 400)

    endpoint = _get_env("APPWRITE_ENDPOINT", "APPWRITE_FUNCTION_API_ENDPOINT").rstrip("/")
    project_id = _get_env("APPWRITE_PROJECT_ID", "APPWRITE_FUNCTION_PROJECT_ID")
    database_id = _get_env("APPWRITE_DATABASE_ID")
    table_id = _get_env("APPWRITE_TABLE_ID", "APPWRITE_COLLECTION_ID")
    api_key = req_headers.get("x-appwrite-key") or os.environ.get("APPWRITE_API_KEY")
    if not api_key:
        return context.res.json({"error": "Missing Appwrite API key or function scope"}, 500)

    url = f"{endpoint}/tablesdb/{database_id}/tables/{table_id}/rows"
    appwrite_payload = json.dumps({
        "rowId": "unique()",
        "data": body,
    }).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=appwrite_payload,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "X-Appwrite-Project": project_id,
            "X-Appwrite-Key": api_key,
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return context.res.json({"ok": True}, resp.status)
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        if hasattr(context, "error"):
            context.error(f"Appwrite HTTP {exc.code}: {err_body}")
        return context.res.json({"error": err_body}, exc.code)
    except urllib.error.URLError as exc:
        if hasattr(context, "error"):
            context.error(f"Appwrite connection error: {exc.reason}")
        return context.res.json({"error": f"Upstream connection error: {exc.reason}"}, 502)
