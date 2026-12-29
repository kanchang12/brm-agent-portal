"""Tills system. A Flask site that keeps its project as nested JSON."""
import base64
import hashlib
import hmac
import json
import os
import re
import time
from pathlib import Path

from flask import Flask, Response, abort, jsonify, request, send_from_directory

HERE = Path(__file__).parent
SITE_ID = "tills"
NETWORK = "tills_project"
SYSTEM = "Tills system"
PROGRAMME = json.loads((HERE / "project.json").read_text(encoding="utf-8"))["programme"]
OPEN_PATHS = {"/mcp", "/agent-manifest.json", "/links.json", f"/{NETWORK}.network.json"}

app = Flask(__name__, static_folder=None)
app.json.ensure_ascii = False
app.config["MAX_CONTENT_LENGTH"] = 65536


def login_secret() -> bytes:
    secret = os.environ.get("LOGIN_SECRET", "")
    return secret.encode() if len(secret) >= 16 else b""


def encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def sign(text: str) -> bytes:
    return hmac.new(login_secret(), text.encode(), hashlib.sha256).digest()


def make_token(username: str) -> str:
    claims = {"sub": username, "aud": SITE_ID, "exp": int(time.time()) + 600}
    text = encode(b'{"alg":"HS256","typ":"JWT"}') + "." + encode(json.dumps(claims).encode())
    return f"{text}.{encode(sign(text))}"


def caller() -> str:
    """Return who is asking, or "" unless the token is signed, unexpired and made for this site."""
    match = re.fullmatch(r"Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)", request.headers.get("Authorization", ""), re.ASCII)
    if not match or not login_secret():
        return ""
    try:
        if not hmac.compare_digest(sign(f"{match[1]}.{match[2]}"), decode(match[3])):
            return ""
        head, claims = json.loads(decode(match[1])), json.loads(decode(match[2]))
        valid = head["alg"] == "HS256" and claims["aud"] == SITE_ID and claims["exp"] > time.time()
        return claims["sub"] if valid and isinstance(claims["sub"], str) else ""
    except (ValueError, KeyError, TypeError):
        return ""


def has_access(username: str) -> bool:
    return username in PROGRAMME["people_with_full_access"]


def read_project(username: str) -> dict:
    """The only place project data leaves the file. Refused lines are only counted."""
    full = has_access(username)
    lines = []
    for section, visibility in (("open", "public"), ("closed", "restricted")):
        if visibility == "restricted" and not full:
            continue
        for label, entry in PROGRAMME[section].items():
            line = {"label": label, "visibility": visibility, "text": entry["note"]}
            if "money" in entry:
                line |= {"approved_gbp": entry["money"]["approved"], "forecast_gbp": entry["money"]["forecast"]}
            lines.append(line)
    return {
        "project": PROGRAMME["name"],
        "system": SYSTEM,
        "access": "full" if full else "public only",
        "lines": lines,
        "hidden_lines": 0 if full else len(PROGRAMME["closed"]),
    }


def base_url() -> str:
    """The address the caller used, so the published files point back to this site."""
    if not re.fullmatch(r"[A-Za-z0-9.\-]+(:\d+)?", request.host):
        abort(400)
    local = re.match(r"(localhost|127\.0\.0\.1)(:|$)", request.host)
    return f"{'http' if local else 'https'}://{request.host}"


def published(name: str) -> Response:
    text = (HERE / "agent" / name).read_text(encoding="utf-8").replace("__BASE__", base_url())
    return Response(text, mimetype="application/json")


@app.after_request
def headers(response: Response) -> Response:
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Cache-Control"] = "no-store"
    if request.path in OPEN_PATHS:
        response.headers["Access-Control-Allow-Origin"] = "*"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        response.headers["Access-Control-Allow-Headers"] = (
            "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id"
        )
        response.headers["Access-Control-Max-Age"] = "600"
    return response


@app.get("/")
def home():
    return send_from_directory(HERE / "public", "index.html")


@app.get("/site.js")
def script():
    return send_from_directory(HERE / "public", "site.js")


@app.get("/health")
def health():
    return jsonify(ok=True)


@app.get("/agent-manifest.json")
def manifest():
    return published("agent-manifest.json")


@app.get("/links.json")
def links():
    return published("links.json")


@app.get(f"/{NETWORK}.network.json")
def network():
    return published("network.json")


@app.get("/api/lines")
def lines():
    return jsonify(read_project(caller()))


@app.post("/api/login")
def login():
    form = request.get_json(silent=True)
    form = form if isinstance(form, dict) else {}
    username, password = str(form.get("username", "")), str(form.get("password", ""))
    if not login_secret():
        return jsonify(error="Sign-in is off. Set LOGIN_SECRET (16 characters or more)."), 503
    expected = os.environ.get("DEMO_PASSWORD") or "demo1234"
    if not hmac.compare_digest(expected.encode(), password.encode()) or not has_access(username):
        return jsonify(error="This system does not accept that account."), 401
    return jsonify(username=username, token=make_token(username))


@app.post("/mcp")
def mcp():
    call = request.get_json(silent=True)
    if not isinstance(call, dict) or not isinstance(call.get("method"), str):
        return jsonify(jsonrpc="2.0", id=None, error={"code": -32700, "message": "Invalid request."}), 400
    if "id" not in call:
        return "", 202
    reply = {"jsonrpc": "2.0", "id": call["id"]}
    params = call.get("params") if isinstance(call.get("params"), dict) else {}
    method = call["method"]
    if method == "initialize":
        reply["result"] = {
            "protocolVersion": "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SYSTEM, "version": "1"},
        }
    elif method == "ping":
        reply["result"] = {}
    elif method == "tools/list":
        reply["result"] = {"tools": [{
            "name": "read_project",
            "description": f"Read the lines of the {PROGRAMME['name']} project that the signed-in person may see.",
            "inputSchema": {"type": "object", "properties": {}},
        }]}
    elif method == "tools/call" and params.get("name") == "read_project":
        text = json.dumps(read_project(caller()), ensure_ascii=False)
        reply["result"] = {"content": [{"type": "text", "text": text}], "isError": False}
    else:
        reply["error"] = {"code": -32601, "message": "Unknown method or tool."}
    return jsonify(reply)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8000")))
