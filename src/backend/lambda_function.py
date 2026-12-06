import base64
import hmac
import json
import os
import urllib.error
import urllib.request


def _get_required_env(name: str, fallback: str | None = None) -> str:
    """Return a required environment variable, optionally checking a fallback name."""
    value = os.environ.get(name) or (os.environ.get(fallback) if fallback else None)
    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value


def _json_response(status_code: int, payload: dict) -> dict:
    """Format an AWS Lambda Function URL JSON response."""
    return {
        "statusCode": status_code,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(payload),
    }


def lambda_handler(event, context):
    """Validate ESP32 device secret and forward JSON payloads to Appwrite TablesDB."""
    device_secret = _get_required_env("DEVICE_SECRET")
    headers = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    provided_secret = headers.get("x-device-secret", "")
    if not hmac.compare_digest(provided_secret, device_secret):
        return _json_response(401, {"error": "Unauthorized"})

    raw_body = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        try:
            raw_body = base64.b64decode(raw_body).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            return _json_response(400, {"error": "Invalid base64 body"})

    try:
        body = json.loads(raw_body)
    except json.JSONDecodeError:
        return _json_response(400, {"error": "Invalid JSON"})

    if not isinstance(body, dict):
        return _json_response(400, {"error": "JSON body must be an object"})

    endpoint = _get_required_env("APPWRITE_ENDPOINT").rstrip("/")
    project_id = _get_required_env("APPWRITE_PROJECT_ID")
    database_id = _get_required_env("APPWRITE_DATABASE_ID")
    table_id = _get_required_env("APPWRITE_TABLE_ID", fallback="APPWRITE_COLLECTION_ID")
    api_key = _get_required_env("APPWRITE_API_KEY")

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
            return _json_response(resp.status, {"ok": True})
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        return _json_response(exc.code, {"error": err_body})
    except urllib.error.URLError as exc:
        return _json_response(502, {"error": f"Upstream connection error: {exc.reason}"})
