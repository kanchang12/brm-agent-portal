// The project board. It shows exactly what each project system sent, not what the AI wrote.
const pounds = (value) => `£${value.toLocaleString("en-GB")}`;

export class Board {
  static systems = [];
  static person = null;
  static results = new Map(); // system id -> the system's own reply

  static start({ systems, person }) {
    Board.systems = systems;
    Board.person = person;
    for (const item of systems) Board.card(item).append(Board.text("p", "Not asked yet.", "empty"));
  }

  static text(tag, value, className = "") {
    const element = document.createElement(tag);
    element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  // Returns the empty body of a system's card, creating the card the first time.
  static card(item) {
    let card = document.getElementById(`card-${item.id}`);
    if (!card) {
      card = document.createElement("article");
      card.id = `card-${item.id}`;
      const head = document.createElement("header");
      head.append(Board.text("h3", item.project));
      if (item.url) {
        const link = Board.text("a", item.system);
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener";
        head.append(link);
      }
      card.append(head, document.createElement("div"));
      document.getElementById("cards").append(card);
    }
    const body = card.querySelector("div");
    body.replaceChildren();
    return body;
  }

  // Called with the raw reply of a project system.
  static record(address, reply) {
    const item = Board.systems.find((system) => address === `${system.url}/mcp`);
    let data;
    try { data = JSON.parse(reply); } catch { return; }
    if (!item || !Array.isArray(data.lines)) return;
    Board.results.set(item.id, data);
    const body = Board.card(item);
    const list = document.createElement("ul");
    for (const line of data.lines) {
      const row = document.createElement("li");
      row.append(Board.text("strong", line.label), Board.text("span", line.text));
      list.append(row);
    }
    for (let i = 0; i < data.hidden_lines; i += 1) {
      const row = document.createElement("li");
      row.className = "refused";
      row.append(Board.text("strong", "Restricted"), Board.text("span", `Refused by the ${item.system}`));
      list.append(row);
    }
    const time = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const sent = data.hidden_lines ? `Sent ${data.lines.length} of ${data.lines.length + data.hidden_lines} lines at ${time}` : `Sent all ${data.lines.length} lines at ${time}`;
    body.append(list, Board.text("p", sent, "sent"));
  }

  // Adds the budgets the systems sent. The sums are done here, never by the AI.
  static totals() {
    const rows = [];
    for (const data of Board.results.values()) {
      const budget = data.lines.find((line) => Number.isFinite(line.approved_gbp));
      if (budget) rows.push({ project: data.project, approved: budget.approved_gbp, forecast: budget.forecast_gbp });
    }
    if (!rows.length) return { ok: false, reason: "No budget line has been received, so there is nothing to add up." };
    const approved = rows.reduce((sum, row) => sum + row.approved, 0);
    const forecast = rows.reduce((sum, row) => sum + row.forecast, 0);
    const gap = forecast - approved;
    const verdict = gap > 0 ? `${pounds(gap)} over` : gap < 0 ? `${pounds(-gap)} under` : "on budget";
    const panel = document.getElementById("totals");
    panel.hidden = false;
    panel.replaceChildren(
      Board.text("h3", `Budget, ${rows.length} project${rows.length === 1 ? "" : "s"}`),
      Board.text("p", verdict, gap > 0 ? "verdict over" : "verdict"),
      Board.text("p", `${pounds(approved)} approved, ${pounds(forecast)} forecast`),
    );
    return {
      ok: true, projects: rows.map((row) => row.project),
      approved: pounds(approved), forecast: pounds(forecast), result: verdict,
    };
  }
}
