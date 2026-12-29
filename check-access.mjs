// Signs in as every demo account and checks what each system sends back.
// Run: node check-access.mjs https://your-portal.koyeb.app [demo password]
const portal = (process.argv[2] || "http://localhost:8105").replace(/\/$/, "");
const password = process.argv[3] || "demo1234";
const owners = { warehouse: "warehouse.manager", tills: "tills.manager", shop: "shop.manager", loyalty: "loyalty.manager" };
const json = (body, headers = {}) => ({ method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

const setup = await (await fetch(`${portal}/api/setup`)).json();
if (setup.missing.length) throw new Error(`Portal setup is not finished: ${setup.missing.join(", ")}`);
let failed = 0;
for (const username of ["", "boss", ...Object.values(owners)]) {
  let cookie = "";
  if (username) {
    const login = await fetch(`${portal}/api/login`, json({ username, password }));
    if (!login.ok) throw new Error(`${username} could not sign in: ${(await login.json()).error}`);
    cookie = login.headers.get("set-cookie").split(";")[0];
  }
  const passes = (await (await fetch(`${portal}/api/passes`, json({}, { cookie }))).json()).http_headers;
  const cells = [];
  for (const system of setup.systems) {
    const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_project", arguments: {} } };
    const reply = await (await fetch(`${system.url}/mcp`, json(call, passes[`${system.url}/mcp`] || {}))).json();
    const data = JSON.parse(reply.result.content[0].text);
    const expected = username === "boss" || owners[system.id] === username ? 3 : 1;
    const right = data.lines.length === expected && data.hidden_lines === 3 - expected;
    if (!right) failed += 1;
    cells.push(`${system.id} ${data.lines.length}/3 ${right ? "ok" : "WRONG"}`);
  }
  console.log((username || "(not signed in)").padEnd(20), cells.join("   "));
}
console.log(failed ? `${failed} wrong` : "All access rules are right.");
process.exitCode = failed ? 1 : 0;
