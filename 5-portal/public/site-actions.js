// What the portal's own agents can do on this page.
import { Board } from "./board.js";

const nothing = { type: "object", additionalProperties: false, properties: {} };

export function registerActions(actions) {
  actions.register({
    name: "who_is_asking",
    description: "Tells you who is signed in on this page and which project is theirs. It does not give access to anything.",
    effect: "read",
    inputSchema: nothing,
    execute: () => (Board.person
      ? { signed_in: true, username: Board.person.username, title: Board.person.title, own_project: Board.person.project || "all four projects" }
      : { signed_in: false, note: "A visitor who is not signed in. The systems send visitors public lines only." }),
  });
  actions.register({
    name: "show_budget_totals",
    description: "Adds up the budgets the project systems have sent and shows the total on the page. Call it after the systems have answered.",
    effect: "write",
    inputSchema: nothing,
    execute: () => Board.totals(),
  });
}
