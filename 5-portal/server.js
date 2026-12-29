// The portal: signs people in and gives them a short-lived pass for each project system.
// It holds no project data, and it does not decide who may see a project. Each system does.
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { buildManifest, buildNetwork, NETWORK } = require("./agents.js");

const PUBLIC = path.join(__dirname, "public");
const PASS_SECONDS = 600;
const SESSION_SECONDS = 8 * 60 * 60;
const secret = (process.env.LOGIN_SECRET || "").length >= 16 ? process.env.LOGIN_SECRET : "";
const demoPassword = process.env.DEMO_PASSWORD || "demo1234";

const people = new Map([
  ["boss", { title: "Top boss", project: null }],
  ["warehouse.manager", { title: "Project manager, Warehouse rollout", project: "Warehouse rollout" }],
  ["tills.manager", { title: "Project manager, Store tills", project: "Store tills" }],
  ["shop.manager", { title: "Project manager, Online shop", project: "Online shop" }],
  ["loyalty.manager", { title: "Project manager, Loyalty app", project: "Loyalty app" }],
]);

const systems = [
  { id: "warehouse", project: "Warehouse rollout", system: "Warehouse system", network: "warehouse_project", variable: "WAREHOUSE_URL" },
  { id: "tills", project: "Store tills", system: "Tills system", network: "tills_project", variable: "TILLS_URL" },
  { id: "shop", project: "Online shop", system: "Online shop system", network: "online_shop_project", variable: "SHOP_URL" },
  { id: "loyalty", project: "Loyalty app", system: "Loyalty system", network: "loyalty_app_project", variable: "LOYALTY_URL" },
].map((item) => ({ ...item, url: siteAddress(process.env[item.variable]) }));

// Accepts "name.koyeb.app", "https://name.koyeb.app/" and similar, and returns the origin.
function siteAddress(value) {
  const text = (value || "").trim();
  if (!text) return "";
  try {
    return new URL(/^https?:\/\//.test(text) ? text : `https://${text}`).origin;
  } catch {
    return "";
  }
}

const missing = [
  ...(secret ? [] : ["LOGIN_SECRET (16 characters or more)"]),
  ...systems.filter((item) => !item.url).map((item) => item.variable),
];
if (missing.length) console.warn(`Not set or not valid: ${missing.join(", ")}`);

const b64 = (value) => Buffer.from(value).toString("base64url");
const sign = (text) => crypto.createHmac("sha256", secret).update(text).digest();
const same = (a, b) => {
  const [x, y] = [a, b].map((value) => crypto.createHash("sha256").update(value).digest());
  return crypto.timingSafeEqual(x, y);
};

function makeToken(username, audience, seconds) {
  const claims = { sub: username, aud: audience, exp: Math.floor(Date.now() / 1000) + seconds };
  const text = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify(claims))}`;
  return `${text}.${b64(sign(text))}`;
}

// The signed-in username from the session cookie, or "".
function signedIn(request) {
  const match = /(?:^|;\s*)session=([\w-]+)\.([\w-]+)\.([\w-]+)(?:;|$)/.exec(request.headers.cookie || "");
  if (!match || !secret) return "";
  if (!same(sign(`${match[1]}.${match[2]}`), Buffer.from(match[3], "base64url"))) return "";
  try {
    const claims = JSON.parse(Buffer.from(match[2], "base64url").toString("utf8"));
    return claims.aud === "portal" && claims.exp > Date.now() / 1000 && people.has(claims.sub) ? claims.sub : "";
  } catch {
    return "";
  }
}

const isLocal = (request) => /^(localhost|127\.0\.0\.1)(:|$)/.test(request.headers.host || "");
function setSession(request, response, value, seconds) {
  const secure = isLocal(request) ? "" : "; Secure";
  response.setHeader("Set-Cookie", `session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure}`);
}

const person = (username) => (username ? { username, ...people.get(username) } : null);

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16384) return {};
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) || {};
  } catch {
    return {};
  }
}

const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };

function send(response, status, body, type = "application/json") {
  response.writeHead(status, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-cache" });
  response.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function sendFile(response, route) {
  const target = path.normalize(path.join(PUBLIC, route === "/" ? "index.html" : route));
  if (!target.startsWith(PUBLIC + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return send(response, 404, { error: "Not found." });
  }
  if (route === "/runtime/sandbox-worker.js") {
    response.setHeader("Content-Security-Policy", "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'");
  }
  return send(response, 200, fs.readFileSync(target), types[path.extname(target)] || "application/octet-stream");
}

const published = new Map([
  ["/agent-manifest.json", () => buildManifest(systems)],
  [`/${NETWORK}.network.json`, () => buildNetwork(systems)],
  ["/links.json", () => ({ version: 1, networks: { [NETWORK]: {} } })],
]);

async function handle(request, response) {
  let route;
  try {
    route = decodeURIComponent((request.url || "/").split("?")[0]);
  } catch {
    return send(response, 400, { error: "Bad address." });
  }
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (published.has(route)) {
    response.setHeader("Access-Control-Allow-Origin", "*");
    return send(response, 200, published.get(route)());
  }
  if (route.startsWith("/api/")) {
    response.setHeader("Cache-Control", "no-store");
    const username = signedIn(request);
    if (route === "/api/setup" && request.method === "GET") {
      const list = systems.map(({ id, project, system, url }) => ({ id, project, system, url }));
      return send(response, 200, { person: person(username), systems: list, missing, showDemoPassword: !process.env.DEMO_PASSWORD });
    }
    if (request.method !== "POST" || !/^application\/json/.test(request.headers["content-type"] || "")) {
      return send(response, 405, { error: "Use POST with JSON." });
    }
    if (route === "/api/login") {
      const form = await readJson(request);
      if (!secret) return send(response, 503, { error: "Sign-in is off until LOGIN_SECRET is set." });
      if (!people.has(form.username) || !same(demoPassword, String(form.password ?? ""))) {
        return send(response, 401, { error: "That username and password do not match." });
      }
      setSession(request, response, makeToken(form.username, "portal", SESSION_SECONDS), SESSION_SECONDS);
      return send(response, 200, { person: person(form.username) });
    }
    if (route === "/api/logout") {
      setSession(request, response, "", 0);
      return send(response, 200, { person: null });
    }
    if (route === "/api/passes") {
      // One pass per system. A pass says who the person is, never what they may see,
      // and the other systems reject it.
      const headers = {};
      if (username) {
        for (const item of systems.filter((entry) => entry.url)) {
          headers[`${item.url}/mcp`] = { Authorization: `Bearer ${makeToken(username, item.id, PASS_SECONDS)}` };
        }
      }
      return send(response, 200, { username, http_headers: headers });
    }
    return send(response, 404, { error: "Not found." });
  }
  if (route === "/health") return send(response, 200, { ok: true });
  if (route === "/") {
    // The AI provider is the visitor's choice, so the page may connect to any https address.
    response.setHeader("Content-Security-Policy", [
      "default-src 'self'", "script-src 'self'", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:", "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
      "frame-src https: http://localhost:* http://127.0.0.1:*", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
    ].join("; "));
  }
  return sendFile(response, route);
}

http.createServer((request, response) => {
  handle(request, response).catch((error) => {
    console.error(error);
    if (!response.headersSent) send(response, 500, { error: "Something went wrong." });
  });
}).listen(Number(process.env.PORT) || 8000, "0.0.0.0", () => console.log("Portal is running"));
