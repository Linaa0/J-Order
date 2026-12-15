# Jibu Gas One — LPG Ordering, Dispatch & Fleet Delivery Platform

A complete platform for an LPG distributor: customers order online, staff approve orders and verify payments, a geographical grouping engine proposes shared trips, dispatchers allocate trucks (2 t / 3.5 t / 4.5 t) and drivers, drivers record proof of delivery from their phones (offline-tolerant), and management gets KPIs and exportable reports — all from real database records.

> **Order ≠ delivery.** Each customer keeps their own order (`JGO-2026-000123`). Orders that are close together are planned into a **delivery group** (`GROUP-2026-0007`) and fulfilled by one **trip** (`DLV-2026-00012`) — one truck, one driver, an ordered list of stops.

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
| Super Administrator | admin@jgo.test |
| Order Management | orders@jgo.test |
| Dispatcher | dispatch@jgo.test |
| Finance Officer | finance@jgo.test |
| Inventory Manager | inventory@jgo.test |
| Driver | driver1@jgo.test (also driver2, driver3) |
| Customer | customer1@jgo.test … customer12@jgo.test |

All sample data (products, prices, weights, customers, trucks) is **fictional**, marked “(Sample)” / “DEV SAMPLE”, and only created by `db:seed:dev`, which refuses to run in production. Reset with `npm run db:reset:dev`.

> On Windows with npm 11, if Vite/Vitest report a missing `@rollup/rollup-win32-x64-msvc`, run `npm install` again — it is declared as an optional dependency.

---

## Architecture

```
jibu-gas-one/                 npm workspaces monorepo (TypeScript everywhere)
├── shared/   @jgo/shared     Pure domain logic, no I/O — unit tested
│   └── src/  enums, permissions, order state machine, exact money/weight maths,
│             order totals & fees, haversine, grouping engine, truck selection,
│             route optimiser, payment status, reference formats, settings types
├── server/   @jgo/server     Express 5 API + Drizzle ORM + PostgreSQL
│   ├── drizzle/              SQL migrations (generated from src/db/schema.ts)
│   ├── src/db/               schema, client (pg or PGlite), bootstrap, dev seed
│   ├── src/services/         business services (orders, payments, inventory,
│   │                         dispatch, driver, analytics, notifications, routing…)
│   ├── src/routes/           HTTP routes (auth, public, customer, driver, admin/*)
│   ├── src/http/             authentication, RBAC guards, CSRF guard
│   └── test/                 API integration tests (in-memory PostgreSQL)
└── web/      @jgo/web        React 19 + Vite + Tailwind 4 + TanStack Query
    └── src/                  layouts (staff / customer / driver), pages, components
                              (data table, map, charts, dispatch tools), offline outbox
```

**Key design decisions**

| Concern | Decision |
|---|---|
| Money | `NUMERIC(14,2)` in PostgreSQL; integer-cent arithmetic in code (never floats). |
| Weight | `NUMERIC(12,3)` kg; integer-gram arithmetic. Truck loading uses each product's **actual delivery weight** (gas + cylinder). |
| Order numbers | Per-year counter row incremented with an atomic `INSERT … ON CONFLICT DO UPDATE … RETURNING` inside the order transaction, plus a UNIQUE constraint. Tested with 15 concurrent orders. |
| Integrity | Critical rules are enforced by the database as well as the services: partial unique indexes guarantee *one active group per order*, *one open trip per truck and per driver*, *one active stop per order*, *stock deducted once per order line*; CHECK constraints guarantee non-negative stock, reserved ≤ physical, paid ≤ total, positive quantities, and that finished stops record an outcome. |
| Transactions | Every state change runs in one transaction with row locks (`SELECT … FOR UPDATE`, consistent lock order for inventory). |
| Status | Order status and payment status are separate columns. A state machine (`shared/src/orderStatus.ts`) rejects invalid transitions; ASSIGNED / OUT_FOR_DELIVERY / DELIVERED / FAILED are only set by dispatch & driver services. |
| Time | Stored in UTC; displayed and bucketed in **Africa/Kigali** (UTC+2, no DST). |
| Auth | Server-side sessions (random token in an httpOnly SameSite=Lax cookie; only its SHA-256 is stored), scrypt password hashing, account lock after 5 failures, rate limiting, CSRF header check, Helmet security headers. |
| Audit | Every staff action writes an audit record in the same transaction: who approved, who verified payment, who grouped, who assigned truck/driver, when the driver started, each delivery outcome. |
| Live tracking | Never simulated. The dispatch map shows a truck only when the driver's phone shares real GPS coordinates (opt-in), with a “stale” marker after 10 minutes. |

API reference: `GET /api/docs` lists every endpoint with the permission it requires.

---

## Roles & permissions

Permissions are checked **on the server for every request**; the UI only hides what a role cannot use. A Super Administrator can edit each role's permissions in **Users & roles**.

| Role | Highlights |
|---|---|
| Super Administrator | Everything: users, roles, settings, branches, audit log. |
| Order Management | Review/approve/reject, processing statuses, customer verification, record & verify payments. |
| Dispatcher | Dispatch board, grouping (create/add/remove/split/merge/dissolve), truck & driver assignment, route re-planning. `dispatch.override` (Super Admin by default) is needed to change a trip already in progress. |
| Finance Officer | Payments, verification, refunds, outstanding balances, financial reports. |
| Inventory Manager | Products, prices, weights, stock receipts, adjustments, movements. |
| Driver | Own trips only: start, arrive, deliver / fail with proof, report issues, share location. |
| Customer | Own profile, addresses, orders, payments, invoices and notifications only. |

Sensitive data: TIN, purchase code and customer e-mail are masked for roles without `customers.view_sensitive` (e.g. dispatchers). Proof-of-delivery images are only served to authorised staff, the delivering driver and the owning customer.

---

## Core workflows & business rules

1. **Ordering** — customers pick sizes/quantities, a saved or newly pinned location (must be inside Rwanda), a date and time window (validated against business hours, lead time and booking horizon) and a payment method. Prices and weights are always read from the server; stock availability is checked; the order receives its number and the customer and staff are notified. Re-submitting with the same idempotency key returns the same order.
2. **Review** — staff approve (stock is **reserved**) or reject (reason required, shared with the customer). Customers can cancel only while pending/under review.
3. **Payment** — customers declare Mobile Money / bank payments with the provider reference; finance verifies or rejects. Finance can also record payments directly. A provider reference can only be used once; payments can never exceed the order total. By default an order can only be released for dispatch when fully paid — **pay-on-delivery** methods (cash) are exempt and the driver records the cash, which finance then verifies.
4. **Grouping** — the engine (`shared/src/grouping.ts`) considers only approved / processing / ready orders that are not already grouped or on a trip. Orders are compatible when they are within the configurable proximity threshold, have compatible dates and overlapping time windows (both configurable), and the combined weight fits the largest available truck. Clusters need ≥ 2 orders from ≥ 2 customers; everything else stays single with an explanation (no nearby order, schedule conflict, too heavy, no coordinates). Suggestions **never modify anything** until a dispatcher confirms them, and are re-validated on the server. Manual groups, add/remove, split, merge and dissolve are validated the same way; soft issues (e.g. spread beyond the threshold) need explicit acknowledgement.
5. **Truck & driver** — the system recommends the **smallest available truck that can carry the load** (capacity is a hard limit, with an optional loading margin). Trucks in maintenance, inactive, or already on an open trip cannot be assigned; neither can drivers who are off duty, suspended, have an expired licence or are already booked. Orders must be *Ready for dispatch*.
6. **Route plan** — stops are sequenced from the depot minimising distance plus lateness against customer windows (exact for ≤ 8 stops, nearest-neighbour + 2-opt above). ETAs use the configured average speed and stop time. Distances are labelled *straight-line* unless OSRM road routing is configured.
7. **Delivery** — the driver starts the trip (customers notified), navigates (Google Maps link), marks arrival, and records **Delivered** (recipient name + customer confirmation required; optional signature, photo, cash) or **Failed** (reason required). Delivered orders consume their reservation and deduct stock exactly once. Failed orders keep their reservation and can be rescheduled. Updates made offline are stored on the phone and replayed safely (idempotent `clientMutationId`).
8. **Reports** — KPIs, trends and exports (Excel / PDF) for orders, deliveries, payments, sales, inventory, fleet and customers, filtered by Today / Yesterday / This week / This month / Last month / custom.

---

## Configuration

Everything business-specific is configurable in **Settings** without code changes: company details, logo & colours, truck capacity categories (default 2 t / 3.5 t / 4.5 t), proximity threshold, max stops, loading limit, speed and stop time, delivery fee model (none / flat / per-km / free above), business hours, delivery windows, lead time, booking horizon, payment-before-dispatch policy, payment methods and their customer instructions, branches/depots, low-stock threshold, and notification templates (in-app, SMS, e-mail, WhatsApp).

Environment variables are documented in [`.env.example`](.env.example) (copy to `server/.env`).

---

## Testing

```bash
npm test               # shared domain unit tests + server API integration tests
npm run typecheck
```

- `shared/src/__tests__/domain.test.ts` (39 tests): money/weight precision, order totals and fees, status transitions and guards, payment status, reference formats, truck recommendation and hard capacity limits, grouping (proximity, dates, windows, capacity, max stops, single-customer, no double assignment), composition validation for split/merge, route optimisation.
- `server/test/acceptance.test.ts`: the full Phase 18 scenario through the HTTP API on a real PostgreSQL engine — registration with TIN/purchase code, multi-size orders, unique numbers, approval + reservation, payment verification, grouping suggestion, 2-tonne recommendation for 844 kg, trip planning, driver start/arrive/deliver with signature, idempotent replay, single stock deduction, reports and audit trail.
- `server/test/rules.test.ts`: concurrent order numbering, validation, invalid transitions, reservation release, insufficient stock, duplicate/over-payments, one-group-per-order, split/merge/dissolve, truck capacity/availability/double-booking, driver eligibility, failed delivery & rescheduling, authentication, CSRF, RBAC, customer data isolation, sensitive-data masking, account lockout.

---

## Production deployment

1. Provision **PostgreSQL 14+** and set `DATABASE_URL` (PGlite is refused in production).
2. Set `NODE_ENV=production`, `COOKIE_SECURE=true`, `TRUST_PROXY=true` (behind a reverse proxy), `APP_ORIGIN`, and `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` for the first Super Administrator (forced to change password at first sign-in).
3. Recommended: use the Docker package (`docker compose up -d --build`) described in [DEPLOY.md](DEPLOY.md). Manual alternative — build and start:
   ```bash
   npm ci
   npm run build          # web → web/dist, API → server/dist
   npm run db:migrate     # or let the server apply migrations on start
   npm start              # serves API and the built web app on PORT
   ```
4. Serve over HTTPS (e.g. Nginx/Caddy in front). Keep `UPLOAD_DIR` on persistent storage.
5. In Settings: add the depot (Branches), products with real prices and **actual delivery weights**, trucks, drivers, payment-method instructions, and company branding.

**Backups**: schedule `pg_dump` (daily full + WAL archiving or managed-database point-in-time recovery) and back up `UPLOAD_DIR` (proof-of-delivery photos/signatures, logo, product images). Test restores regularly.

**Map tiles**: the default OpenStreetMap tile server is fine for development but its usage policy does not allow heavy production use — set `VITE_MAP_TILE_URL` to a commercial or self-hosted tile service.

---

## Integrations — what is and isn't connected

| Integration | Status |
|---|---|
| Payment providers (MTN MoMo, Airtel Money, banks) | **Not connected.** Payments are declared by customers or recorded by staff and verified manually by finance. `payment_methods.provider_key` and `services/payments.ts` are the integration points once credentials and API documentation are available (verify callbacks server-side, keep the duplicate-reference constraint). |
| E-mail | **Supported via SMTP** (`EMAIL_PROVIDER=smtp`, `SMTP_URL`, `EMAIL_FROM`): password resets, verification and customer order updates are queued and sent by a background worker; each message's status (sent / failed with error / skipped) is visible in Settings → Notifications. Without SMTP, links are written to the server log. |
| SMS / WhatsApp Business | **Not connected.** Messages are rendered from templates and stored with status `NOT_CONFIGURED`; add a sender in `services/messaging.ts` once a provider account exists. |
| Road routing | Optional OSRM (`ROUTING_PROVIDER=osrm`); otherwise straight-line estimates, labelled as such. |
| Vehicle GPS trackers | Not connected. Live position comes only from the driver app's opt-in location sharing; a hardware tracker can post to the same `driver_locations` table. |
| RRA EBM (fiscal invoices) | Not connected. Generated PDFs are **pro-forma invoices / receipts** and state that they are not EBM tax invoices. |

---

## Assumptions to confirm with the business

- **Branding**: the official site could not be read automatically, so the UI uses neutral navy/orange colours and a text wordmark; upload the real logo and colours in Settings → Branding.
- **No prices, cylinder sizes, weights, fees or payment instructions are assumed** — sample values exist only in development data.
- **One open trip per truck and per driver** at a time (a truck can do several trips a day, sequentially). Loading several groups onto one truck is intentionally not supported.
- **Payment before dispatch** is required by default except for pay-on-delivery methods (configurable).
- **TIN** is validated as 9 digits (RRA format) and required for business accounts; purchase code is free text.
- **Delivery fee per km** uses straight-line distance from the default depot.
- **Empty-cylinder returns** (exchange) are not tracked as separate inventory; product categories distinguish refills from new cylinders.
