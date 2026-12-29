// Shows this system's three lines. The server decides which lines it sends.
const $ = (id) => document.getElementById(id);
let token = "";

async function load() {
  const response = await fetch("/api/lines", { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store" });
  const data = await response.json();
  const list = $("lines");
  list.replaceChildren();
  for (const line of data.lines) list.append(row(line.label, line.text, line.visibility));
  for (let i = 0; i < data.hidden_lines; i += 1) list.append(row("Restricted", "Sign in with an account this system accepts.", "locked"));
  $("access").textContent = data.access === "full" ? "You can see all 3 lines." : "You can see the public line only.";
}

function row(label, text, visibility) {
  const item = document.createElement("li");
  item.className = visibility;
  for (const [name, value] of [["label", label], ["text", text], ["tag", visibility === "locked" ? "locked" : visibility]]) {
    const cell = document.createElement("span");
    cell.className = name;
    cell.textContent = value;
    item.append(cell);
  }
  return item;
}

$("login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const response = await fetch("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: $("username").value.trim(), password: $("password").value }),
  });
  const data = await response.json();
  token = response.ok ? data.token : "";
  $("message").textContent = response.ok ? `Signed in as ${data.username}.` : data.error;
  $("password").value = "";
  load();
});

load().catch(() => { $("access").textContent = "The lines could not be loaded. Refresh the page."; });
