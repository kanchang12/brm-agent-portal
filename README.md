# BRM Agent Portal

A business relationship manager runs four projects. Each one lives in a different system, and the systems do not talk to each other. This portal lets the manager ask one question and get an answer from all four.

Each project system has its own agent and decides for itself who may see what. The portal only says who is asking.

IT Firm One, Retail Firm One and all the data are made up.

## The five sites

| | Site | Folder | Deploy |
|---|---|---|---|
| 1 | Warehouse rollout, PHP | `1-warehouse-php` | [![Deploy to Koyeb](https://www.koyeb.com/static/images/deploy/button.svg)](https://app.koyeb.com/deploy?type=git&builder=dockerfile&repository=github.com/kanchang12/brm-agent-portal&branch=main&workdir=1-warehouse-php&name=retail-warehouse&service_type=web&ports=8000;http;/&env%5BLOGIN_SECRET%5D=) |
| 2 | Store tills, Python Flask | `2-tills-flask` | [![Deploy to Koyeb](https://www.koyeb.com/static/images/deploy/button.svg)](https://app.koyeb.com/deploy?type=git&builder=dockerfile&repository=github.com/kanchang12/brm-agent-portal&branch=main&workdir=2-tills-flask&name=retail-tills&service_type=web&ports=8000;http;/&env%5BLOGIN_SECRET%5D=) |
| 3 | Online shop, Node.js | `3-shop-node` | [![Deploy to Koyeb](https://www.koyeb.com/static/images/deploy/button.svg)](https://app.koyeb.com/deploy?type=git&builder=dockerfile&repository=github.com/kanchang12/brm-agent-portal&branch=main&workdir=3-shop-node&name=retail-shop&service_type=web&ports=8000;http;/&env%5BLOGIN_SECRET%5D=) |
| 4 | Loyalty app, Java | `4-loyalty-java` | [![Deploy to Koyeb](https://www.koyeb.com/static/images/deploy/button.svg)](https://app.koyeb.com/deploy?type=git&builder=dockerfile&repository=github.com/kanchang12/brm-agent-portal&branch=main&workdir=4-loyalty-java&name=retail-loyalty&service_type=web&ports=8000;http;/&env%5BLOGIN_SECRET%5D=) |
| 5 | The portal | `5-portal` | [![Deploy to Koyeb](https://www.koyeb.com/static/images/deploy/button.svg)](https://app.koyeb.com/deploy?type=git&builder=dockerfile&repository=github.com/kanchang12/brm-agent-portal&branch=main&workdir=5-portal&name=retail-portal&service_type=web&ports=8000;http;/&env%5BLOGIN_SECRET%5D=&env%5BWAREHOUSE_URL%5D=&env%5BTILLS_URL%5D=&env%5BSHOP_URL%5D=&env%5BLOYALTY_URL%5D=) |

Each system holds three lines: one public, two restricted.

## Put it on Koyeb

1. Upload this repo to GitHub. The buttons above expect `github.com/kanchang12/brm-agent-portal` and the branch `main`. With another name, edit the links or use the settings below.
2. Think of one long password of 16 characters or more. This is `LOGIN_SECRET`. Use the same value on all five services, and never put it in this repo.
3. Deploy sites 1 to 4. Copy the address Koyeb gives each one.
4. Deploy site 5 with `LOGIN_SECRET` and the four addresses in `WAREHOUSE_URL`, `TILLS_URL`, `SHOP_URL` and `LOYALTY_URL`.
5. Check it: `node check-access.mjs https://your-portal-address`

To set a service up by hand: choose this GitHub repo, the **Dockerfile** builder, the folder from the table as **Work directory**, and port **8000**.

If the portal shows a yellow bar, it names the settings that are missing.

## Try it

Open the portal and add an AI key in **AI model settings**. Then sign in. Every account uses the password `demo1234`, unless you set `DEMO_PASSWORD` on all five services.

| Username | Sees |
|---|---|
| `boss` | All four projects |
| `warehouse.manager` | Warehouse rollout |
| `tills.manager` | Store tills |
| `shop.manager` | Online shop |
| `loyalty.manager` | Loyalty app |

- As `boss`, ask "How are all four projects doing?"
- As `warehouse.manager`, ask "How is the warehouse project?" Then ask "What is the online shop budget?" The Online shop system refuses.

Nobody needs an account to see the public lines.

## How it works

1. The visitor asks a question in the portal. The agents run in the visitor's browser, with the visitor's own AI key.
2. The portal's agent asks permission, then loads the agent that the project's site publishes.
3. That agent calls its own system. The browser attaches a pass that says who is asking. The AI model never sees the pass.
4. The system checks the pass against its own access list and sends only the lines that person may see. Refused lines never leave the system, so the AI cannot reveal them.
5. The page shows exactly what each system sent. The budget total is added up by code, not by the AI.

A pass lasts 10 minutes and works on one system only. All five services share `LOGIN_SECRET`, which keeps the demo easy to set up. A real rollout should use the company's own sign-in service, so that no project system could create a pass.

## Run it on your computer

`docker compose up --build`, then open http://localhost:8105

## Files each site publishes

`agent-manifest.json`, `links.json` and `<network>.network.json`, as the [open agentic web specification](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md) asks.

## Licence

Apache 2.0. `5-portal/public/runtime` is an unchanged copy of the browser runtime from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), also Apache 2.0.
