# ShopKart Support Console (`shopkart-app`)

The **application under test** for the Order Cancellation & Refund Management project.

ShopKart is an e-commerce company. This internal console is what its customer-support agents use to find a customer's order, **cancel** it, or issue a **full / partial refund**. High-value refunds go to a supervisor for **approval**. A simulated payment gateway settles refunds a few seconds later.

> **Who owns this repo?** In the team setup, the **development team** owns this repo. QA (you) clones it to run the app locally and reads the docs, but writes tests in the separate automation repo (`shopkart-e2e-playwright`). QA does not fix application code. You log defects, and the developers ship a fixed build.

| | |
|---|---|
| UI | Plain HTML + JavaScript pages served by Express |
| API | REST / JSON, see [docs/API.md](docs/API.md) |
| Database | SQLite, see [docs/DATABASE.md](docs/DATABASE.md) |
| Requirements | [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md) (test from this!) |
| Node.js | 22.13 or newer (uses Node's built-in SQLite, so **nothing has to compile** on Windows) |

---

## Run it on Windows (first time)

Open **VS Code → Terminal → New Terminal**, type `cmd` and press Enter (Command Prompt avoids PowerShell script errors). Then:

```bat
cd C:\projects\shopkart-app
node -v
npm install
npm start
```

`node -v` must print **v22.13.0 or higher**. You should see:

```
  ShopKart Support Console  |  build 1.3.0
  App:      http://localhost:3000
  Health:   http://localhost:3000/api/health
```

Open **http://localhost:3000** and sign in with **agent@shopkart.com / Password@123**.

Keep that terminal open; closing it stops the app. Press **Ctrl + C** to stop it.

### Logins (all use `Password@123`)

| Email | Role |
|---|---|
| agent@shopkart.com | AGENT |
| supervisor@shopkart.com | SUPERVISOR (approves refunds > ₹5,000) |
| viewer@shopkart.com | VIEWER (read-only) |
| disabled@shopkart.com | disabled account |

---

## Builds: 1.3.0 vs 1.4.0

The app can run as two releases, like the QA and next-release environments at a company:

| Command | Build | Meaning |
|---|---|---|
| `npm start` | **1.3.0** | The build currently in QA. It contains defects that your tests should catch. |
| `npm run start:fixed` | **1.4.0** | The developers' fix release. Use it to **retest and close** the defects you logged. |

The build number shows in the yellow banner, the page footer, and `GET /api/health`.

## Configuration (optional)

Copy `.env.example` to `.env` to change settings:

```bat
copy .env.example .env
```

| Variable | Default | What it does |
|---|---|---|
| `PORT` | 3000 | Port the app listens on |
| `SHOPKART_BUILD` | 1.3.0 | Build to run (`1.4.0` = fixes applied) |
| `REFUND_PROCESSING_DELAY_MS` | 3000 | How long the "payment gateway" takes to settle a refund |
| `API_LATENCY_MS` | 300 | Fake network delay on GET order endpoints, so your tests must wait properly |
| `ENABLE_TEST_API` | true | Turns on `POST /api/test/reset` |
| `TEST_API_KEY` | local-test-key | Header value required by the reset endpoint |

## Reset the test data

- While the app is running, automation calls `POST /api/test/reset` with header `x-test-api-key: local-test-key`.
- By hand: stop the app (Ctrl + C), run `npm run db:reset`, then `npm start` again.

---

## Push this repo to your GitHub (one time)

1. On github.com click **New repository** → name it `shopkart-app` → leave "Add a README" **unticked** → **Create repository**.
2. In the project folder, run:

```bat
git init
git add .
git commit -m "ShopKart Support Console v1.3.0"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/shopkart-app.git
git push -u origin main
```

## Project structure

```
shopkart-app/
├── src/
│   ├── server.js               starts the app + refund worker
│   ├── app.js                  Express setup and page routes
│   ├── config.js               env settings and business-rule constants
│   ├── auth.js                 login sessions and role checks
│   ├── routes/api.js           all REST endpoints
│   ├── services/               order, refund and audit logic
│   ├── workers/                simulated payment gateway
│   └── db/                     schema.sql, seed data, reset script
├── public/                     UI pages (login, orders, order details, create order, approvals)
└── docs/
    ├── BUSINESS_RULES.md       requirements and test data
    ├── API.md                  endpoint reference
    ├── DATABASE.md             tables and handy SQL queries
    └── dev-only/               developer notes (QA: don't open until told to)
```
