// Starts the page: sign-in, the project board and the assistant.
import { Board } from "./board.js";

const $ = (id) => document.getElementById(id);

async function post(route, body = {}) {
  const response = await fetch(route, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { ok: response.ok, data: await response.json() };
}

function showPerson(person) {
  $("person").textContent = person ? `${person.title} (${person.username})` : "Not signed in. You can see public lines only.";
  $("sign-in").hidden = !!person;
  $("sign-out").hidden = !person;
}

function wireSignIn(setup) {
  $("password-hint").textContent = setup.showDemoPassword ? "Every demo account uses the password demo1234." : "Ask the site owner for the demo password.";
  $("sign-in").addEventListener("click", () => $("sign-in-box").showModal());
  $("close-box").addEventListener("click", () => $("sign-in-box").close());
  for (const button of document.querySelectorAll("[data-user]")) {
    button.addEventListener("click", () => {
      $("username").value = button.dataset.user;
      $("password").focus();
    });
  }
  $("sign-in-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const { ok, data } = await post("/api/login", { username: $("username").value.trim(), password: $("password").value });
    // Reload, so nothing from the last person's chat or board is left on the page.
    if (ok) location.reload();
    else $("sign-in-error").textContent = data.error;
  });
  $("sign-out").addEventListener("click", async () => {
    await post("/api/logout");
    location.reload();
  });
}

// Connects the sign-in to the agents without the AI model seeing it.
function connectSignIn(engine) {
  const runTurn = engine.runTurn.bind(engine);
  engine.runTurn = async (text, options = {}) => {
    // Fresh passes for every message. The runtime keeps the headers of its first
    // connection, so drop those connections or an old pass would be used again.
    engine._mcpClients = new Map();
    const { data } = await post("/api/passes");
    if ((data.username || "") !== (Board.person?.username || "")) {
      // Someone else signed in from another tab, or the sign-in ran out. Start clean.
      location.reload();
      throw new Error("The sign-in changed, so the page is reloading.");
    }
    return runTurn(text, { ...options, slyData: { ...options.slyData, http_headers: data.http_headers || {} } });
  };
  const resolveMcp = engine.resolveMcp.bind(engine);
  const watched = new WeakSet();
  engine.resolveMcp = async (...args) => {
    const client = await resolveMcp(...args);
    if (!watched.has(client)) {
      watched.add(client);
      const callTool = client.callTool.bind(client);
      client.callTool = async (...call) => {
        const reply = await callTool(...call);
        Board.record(client.url, reply);
        return reply;
      };
    }
    return client;
  };
}

async function startAssistant() {
  try {
    const { boot } = await import("./runtime/index.js");
    const { engine } = await boot("#agent-app", {
      originUrl: location.origin,
      sandboxWorkerUrl: "/runtime/sandbox-worker.js",
    });
    connectSignIn(engine);
    const needsKey = !engine.byokKey || engine.byokKey === "demo";
    $("assistant-status").textContent = needsKey ? "Add your AI key below to start asking." : "Ready.";
  } catch (error) {
    console.error(error);
    $("assistant-status").textContent = "The assistant could not start. Refresh the page to try again.";
  }
}

const setup = await (await fetch("/api/setup", { cache: "no-store" })).json();
if (setup.missing.length) {
  $("setup-note").hidden = false;
  $("setup-note").textContent = `Setup is not finished. Set these on the portal service: ${setup.missing.join(", ")}.`;
}
showPerson(setup.person);
wireSignIn(setup);
Board.start(setup);
await startAssistant();
