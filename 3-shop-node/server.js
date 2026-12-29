// Online shop system. Plain Node.js, no packages. Its project is a list of tickets.
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SITE_ID = "shop";
const NETWORK = "online_shop_project";
const PROJECT = "Online shop";
const SYSTEM = "Online shop system";
const file = (...parts) => fs.readFileSync(path.join(__dirname, ...parts), "utf8");
const tickets = JSON.parse(file("tickets.json"));
const members = new Map(Object.entries(JSON.parse(file("members.json"))));
const secret = (process.env.LOGIN_SECRET || "").length >= 16 ? process.env.LOGIN_SECRET : "";
const demoPassword = process.env.DEMO_PASSWORD || "demo1234";

const sign = (text) => crypto.createHmac("sha256", secret).update(text).digest();
const b64 = (value) => Buffer.from(value).toString("base64url");
const same = (a, b) => {
  const [x, y] = [a, b].map((value) => crypto.createHash("sha256").update(value).digest());
  return crypto.timingSafeEqual(x, y);
};

function makeToken(username) {
  const claims = { sub: username, aud: SITE_ID, exp: Math.floor(Date.now() / 1000) + 600 };
  const text = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify(claims))}`;
  return `${text}.${b64(sign(text))}`;
}

// Who is asking. Returns "" unless the token is signed, unexpired and made for this site.
function caller(request) {
  const match = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(request.headers.authorization || "");
  if (!match || !secret) return "";
  if (!same(sign(`${match[1]}.${match[2]}`), Buffer.from(match[3], "base64url"))) return "";
  try {
    const [head, claims] = [match[1], match[2]].map((part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8")));
    const valid = head.alg === "HS256" && claims.aud === SITE_ID && claims.exp > Date.now() / 1000;
    return valid && typeof claims.sub === "string" ? claims.sub : "";
  } catch {
    return "";
  }
}

// The only place project data leaves the ticket list. Refused tickets are only counted.
function readProject(username) {
  const level = members.get(username) ?? 0;
  const allowed = tickets.filter((ticket) => ticket.level <= level);
  return {
    project: PROJECT,
    system: SYSTEM,
    access: allowed.length === tickets.length ? "full" : "public only",
    lines: allowed.map((ticket) => ({
      label: ticket.type,
      visibility: ticket.level === 0 ? "public" : "restricted",
      text: ticket.summary,
      ...(ticket.approved ? { approved_gbp: ticket.approved, forecast_gbp: ticket.forecast } : {}),
    })),
    hidden_lines: tickets.length - allowed.length,
  };
}

function answerMcp(call, username) {
  const reply = { jsonrpc: "2.0", id: call.id };
  if (call.method === "initialize") {
    reply.result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: SYSTEM, version: "1" } };
  } else if (call.method === "ping") {
    reply.result = {};
  } else if (call.method === "tools/list") {
    reply.result = { tools: [{
      name: "read_project",
      description: `Read the lines of the ${PROJECT} project that the signed-in person may see.`,
      inputSchema: { type: "object", properties: {} },
    }] };
  } else if (call.method === "tools/call" && call.params?.name === "read_project") {
    reply.result = { content: [{ type: "text", text: JSON.stringify(readProject(username)) }], isError: false };
  } else {
    reply.error = { code: -32601, message: "Unknown method or tool." };
  }
  return reply;
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 65536) return null;
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function send(response, status, body, type = "application/json; charset=utf-8") {
  response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(typeof body === "string" ? body : JSON.stringify(body));
}

const openPaths = new Map([
  ["/agent-manifest.json", "agent-manifest.json"],
  ["/links.json", "links.json"],
  [`/${NETWORK}.network.json`, "network.json"],
]);

async function handle(request, response) {
  const route = (request.url || "/").split("?")[0];
  if (route === "/mcp" || openPaths.has(route)) {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id");
    response.setHeader("Access-Control-Max-Age", "600");
  }
  if (request.method === "OPTIONS") return response.writeHead(204).end();
  if (openPaths.has(route)) {
    // Point the published files back to the address the caller used.
    const host = request.headers.host || "";
    if (!/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) return send(response, 400, { error: "Bad host." });
    const scheme = /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https";
    return send(response, 200, file("agent", openPaths.get(route)).replaceAll("__BASE__", `${scheme}://${host}`));
  }
  if (route === "/mcp") {
    if (request.method !== "POST") return send(response, 405, { error: "Use POST." });
    const call = await readJson(request);
    if (typeof call?.method !== "string") {
      return send(response, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid request." } });
    }
    if (!("id" in call)) return response.writeHead(202).end();
    return send(response, 200, answerMcp(call, caller(request)));
  }
  if (route === "/api/login" && request.method === "POST") {
    const form = (await readJson(request)) || {};
    const username = String(form.username ?? "");
    if (!secret) return send(response, 503, { error: "Sign-in is off. Set LOGIN_SECRET (16 characters or more)." });
    if (!same(demoPassword, String(form.password ?? "")) || !members.has(username)) {
      return send(response, 401, { error: "This system does not accept that account." });
    }
    return send(response, 200, { username, token: makeToken(username) });
  }
  if (route === "/api/lines") return send(response, 200, readProject(caller(request)));
  if (route === "/health") return send(response, 200, { ok: true });
  if (route === "/") return send(response, 200, file("public", "index.html"), "text/html; charset=utf-8");
  if (route === "/site.js") return send(response, 200, file("public", "site.js"), "text/javascript; charset=utf-8");
  return send(response, 404, { error: "Not found." });
}

http.createServer((request, response) => {
  handle(request, response).catch((error) => {
    console.error(error);
    if (!response.headersSent) send(response, 500, { error: "Something went wrong." });
  });
}).listen(Number(process.env.PORT) || 8000, "0.0.0.0", () => console.log(`${SYSTEM} is running`));
