import hmac
import json
import os
import traceback
import urllib.error
import urllib.request


def _get_env(name: str, *fallbacks: str) -> str:
    """Return the first non-empty environment variable among name and fallbacks."""
    for key in (name, *fallbacks):
        value = os.environ.get(key)
        if value:
            return value
    raise RuntimeError(f"Missing required environment variable: {name}")


def _parse_json_body(req):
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

    return json.loads(raw_body or "{}")


def main(context):
    """Validate ESP32 device secret and forward JSON payloads to Appwrite TablesDB."""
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

        try:
            body = _parse_json_body(context.req)
        except (ValueError, TypeError, json.JSONDecodeError):
            return context.res.json({"error": "Invalid JSON"}, 400)

        if not isinstance(body, dict):
            return context.res.json({"error": "JSON body must be an object"}, 400)

        endpoint = _get_env("APPWRITE_ENDPOINT", "APPWRITE_FUNCTION_API_ENDPOINT").rstrip("/")
        project_id = _get_env("APPWRITE_PROJECT_ID", "APPWRITE_FUNCTION_PROJECT_ID")
        database_id = _get_env("APPWRITE_DATABASE_ID")
        table_id = _get_env("APPWRITE_TABLE_ID", "APPWRITE_COLLECTION_ID")
        api_key = req_headers.get("x-appwrite-key") or os.environ.get("APPWRITE_API_KEY")
        if not api_key:
            return context.res.json(
                {"error": "Missing Appwrite API key: enable rows.write scope or set APPWRITE_API_KEY"},
                500,
            )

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

    except RuntimeError as exc:
        if hasattr(context, "error"):
            context.error(str(exc))
        return context.res.json({"error": str(exc)}, 500)
    except Exception as exc:
        if hasattr(context, "error"):
            context.error(traceback.format_exc())
        return context.res.json({"error": f"Unhandled error: {exc}"}, 500)
