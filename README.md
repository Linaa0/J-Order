# Jibu Gas One — LPG ordering app

The ordering app for Jibu Gas One (Kigali, Rwanda). Customers order gas online and follow it to their door. Staff move each order through one simple flow:

**Customer orders → Sales accepts it, picks the delivery way and plans which orders leave together (a trip) → Finance confirms payment → Storekeeper hands the trip to a driver → Customer confirms receipt (or reports a problem, which goes back to Sales).**

Delivery ways (editable in Settings → Delivery ways):

| Way | Serves | Load per trip |
|---|---|---|
| First Cycle | Kigali only | 100 kg – 500 kg. Over 500 kg it comes back for the rest (recorded as extra trips). Under 100 kg it waits for more orders, unless Sales sends it as a special case. |
| First Truck | Outside Kigali only | 2 t – 3.5 t |
| Second Truck | Outside Kigali only | 3.5 t – 7 t |

---

**Going live?** Follow [DEPLOY.md](DEPLOY.md). Staff instructions: [docs/USER_GUIDE.md](docs/USER_GUIDE.md).

## Contents
1. [Quick start (development)](#quick-start-development)
2. [Architecture](#architecture)
3. [Roles & permissions](#roles--permissions)
4. [Core workflows & business rules](#core-workflows--business-rules)
5. [Configuration](#configuration)
6. [Testing](#testing)
7. [Production deployment](#production-deployment)
8. [Integrations — what is and isn't connected](#integrations--what-is-and-isnt-connected)
9. [Assumptions to confirm with the business](#assumptions-to-confirm-with-the-business)

---

## Quick start (development)

Requirements: **Node.js ≥ 20.11** (tested on 22). No database install is needed for development — an embedded PostgreSQL (PGlite) is used when `DATABASE_URL` is empty.

```bash
npm install
npm run db:seed:dev      # migrations + roles/permissions + DEV SAMPLE data
npm run dev              # API on :4000, web on :5173
```

Open http://localhost:5173. Development sample accounts (password `Passw0rd!Dev`):

| Role | E-mail |
|---|---|
| Administrator | admin@jgo.test |
| Sales Officer | sales@jgo.test (also sales2@jgo.test) |
| Finance Officer | finance@jgo.test |
| Storekeeper | store@jgo.test |
| Customer | customer1@jgo.test (to customer12) |

All sample data (products, prices, weights, customers, drivers' names) is **fictional**, marked “(Sample)” / “DEV SAMPLE”, and only created by `db:seed:dev`, which refuses to run in production. Reset with `npm run db:reset:dev`.

> On Windows with npm 11, if Vite/Vitest report a missing `@rollup/rollup-win32-x64-msvc`, run `npm install` again — it is declared as an optional dependency.

---

## Architecture

```
shared/   domain rules used by both sides: order stages, delivery ways and load
          checks (shared/src/delivery.ts), money & weight maths, permissions, settings
server/   Express API + PostgreSQL (Drizzle ORM). Migrations in server/drizzle.
          services/orders.ts  accept, cancel, confirm receipt, problems
          services/store.ts   trips: Sales plans them, the store hands them over
          services/payments.ts, inventory.ts, analytics.ts, notifications.ts …
web/      React app: customer shop and order pages, staff desks (Sales, Finance,
          Store), all orders, customers, payments, products, stock, reports, settings
```

| Topic | How it works |
|---|---|
| Money | `NUMERIC(14,2)` RWF; integer arithmetic, never floats. |
| Weight | Each product's **actual delivery weight** (gas + cylinder) decides which delivery way fits. |
| Stages | `NEW → AWAITING_PAYMENT → READY_AT_STORE → ON_THE_WAY → DELIVERED`, plus `PROBLEM_REPORTED → RESOLVED`, and `CANCELLED`. A state machine (`shared/src/orderStatus.ts`) refuses any other move. |
| Stock | Accepting an order holds its stock; the handover takes it out of the store; cancelling releases it; "deliver again" holds it again. |
| Audit | Every staff action writes an audit record in the same transaction. |

## Roles & permissions

| Role | Works in | Can do |
|---|---|---|
| Sales Officer | Sales desk | Accept new orders and choose Kigali/outside and the delivery way; plan trips (which orders of one delivery way leave together, including sending below the minimum as a special case); change the way while the order is in the store; cancel; follow up problems (mark sorted, or deliver again); confirm receipt for a customer who phones in. |
| Finance Officer | Finance | Confirm or reject payments customers declared; record payments received; refunds. A fully paid order moves to the store by itself. |
| Storekeeper | Store | See the trips Sales planned; when every order in a trip is paid, record the driver's name, phone and plate and hand it over. Products and stock. |
| Administrator | Everything | Users, roles, settings, audit log. |
| Customer | Shop & My orders | Order, pay and send the reference, call the driver, confirm receipt, report a problem (up to 7 days after receipt). |

There are no driver accounts: the storekeeper records who took each load.

## Core workflows & business rules

1. **Order** — the customer picks products, a delivery point (with district) and a time. The district sets Kigali or outside.
2. **Sales** — accepts the order with a delivery way that serves that area (the app suggests the smallest way that fits), then plans trips: orders of one delivery way that leave together. Orders can be planned before they are paid. Below the minimum needs Sales' explicit "send below the minimum" (special case); above the maximum is recorded as several trips.
3. **Finance** — confirms payments. Payment can never exceed the order total and each provider reference can be used once.
4. **Store** — hands a planned trip to a driver once every order in it is paid. Customers get the driver's name and phone.
5. **Customer** — confirms receipt, or reports a problem. Sales sees it immediately.
6. **Reports** — orders placed, sent out and received; loads by delivery way; problems by type; payments; stock; Excel and PDF exports.

## Configuration

Settings covers company details, logo & colours, delivery ways, delivery fees, business hours and time windows, payment methods and their instructions, branches, low-stock threshold and notification templates (in-app, SMS, e-mail, WhatsApp). Environment variables are in [`.env.example`](.env.example).

## Testing

```bash
npm test               # shared domain tests + server API tests
npm run typecheck
```

`server/test/acceptance.test.ts` runs the whole flow through the HTTP API on a real PostgreSQL engine: order → accept → pay → confirm → handover → receipt → problem → deliver again.

## Production deployment

See [DEPLOY.md](DEPLOY.md). In short: PostgreSQL 14+, `NODE_ENV=production`, HTTPS, `npm run build`, `npm start`. Back up the database daily and keep `UPLOAD_DIR` on persistent storage. Use a commercial or self-hosted map tile service in production (`VITE_MAP_TILE_URL`).

## Integrations — what is and isn't connected

| Integration | Status |
|---|---|
| Mobile Money / banks | **Not connected.** Customers send the transaction reference; Finance confirms it. `services/payments.ts` is where a provider API would plug in. |
| E-mail | Supported via SMTP (`EMAIL_PROVIDER=smtp`, `SMTP_URL`, `EMAIL_FROM`). |
| SMS | Africa's Talking, once `AT_API_KEY` and `AT_USERNAME` are set: sign-up and reset codes, and order updates from the templates. |
| WhatsApp | Sign-up and reset codes through the WhatsApp Business Platform once `WHATSAPP_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` are set (SMS is the fallback). Customers send their order to the company, and staff send customers the status, with WhatsApp click-to-chat links (no account needed). |
| Languages | English, Kinyarwanda, French and Kiswahili. The choice is saved on each account; notifications and SMS go out in each person's language. Texts live in `web/src/i18n/*.json`. |
| RRA EBM | Not connected. PDFs are pro-forma invoices / receipts. |

## Assumptions to confirm with the business

- Payment is always confirmed before the store hands an order over (no cash on delivery). Cash is paid at the office.
- The area comes from the district; Sales can override it.
- A load over the maximum is one handover recorded as several trips.
- Customers can report a problem up to 7 days after confirming receipt.
- Sales plans the trips; the storekeeper only records the driver and hands them over.
- Real prices, cylinder sizes and delivery weights must be entered before going live.
