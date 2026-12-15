# Jibu Gas One — staff user guide

Everyone signs in at the same address with their own e-mail and password. What you see depends on your role.

## Order management staff

**Daily routine**
1. **Orders → “Needs review”** tab. Open each new order.
2. Check the customer (name, TIN, purchase code). New customers show *Unverified* — open the customer and **Mark verified** once checked.
3. **Approve** (reserves the cylinders from stock) or **Reject** with a reason the customer will see.
4. When preparation starts: **Start preparation**. When cylinders are loaded-ready: **Ready for dispatch**.
   - Mobile Money / bank orders can only become *Ready for dispatch* once payment is verified.
   - Cash-on-delivery orders can be dispatched unpaid; the driver records the cash.

**Phone or walk-in orders:** Orders → **New order** → search the customer (or **Register new customer** — e-mail is optional) → choose or pin the delivery location → quantities → date/time → payment method → **Create order**. It then follows the same approval steps.

**Internal notes** on an order are visible to staff only.

## Finance

- **Payments → Payment records → status “Pending verification”**: check each reference against the MoMo / bank statement, then **Verify** or **Reject** (reason shown to the customer).
- To record money received directly (e.g. at the office): open the order → **Record payment**. Each provider reference can only be used once.
- **Outstanding balances** tab lists every order still owing money, oldest first.
- **Refunds** are recorded on verified payments of cancelled / rejected / failed orders.
- Cash collected by drivers arrives as *Pending verification* — verify it when the driver hands the cash in.

## Dispatchers

Open the **Dispatch board** each morning.
- **Suggested**: groups of nearby orders that fit one truck. Click one to see the stops on the map, the proposed order of stops and the recommended truck. **Confirm this group** if it makes sense.
- **Unassigned**: tick orders to make your own group, or **Plan single** for one order alone.
- **Need truck**: confirmed groups → **Assign truck & driver**. The smallest truck that fits is recommended; trucks that are full, booked or in maintenance cannot be chosen. Pick an available driver, the date and departure time.
- **Trips**: progress of each trip, delays, and **Assign driver** for trips waiting for one.
- **Grouped deliveries** page: split, merge, remove orders or dissolve groups (only before a truck is assigned — to change a planned trip, cancel the trip from its page first).
- Driver problems appear under **Open issues**; resolve them from the trip page.

## Drivers (phone)

1. Open the app address on the phone and **Add to home screen** — it then opens like an app.
2. **My trips** → open today's trip → **Start trip**.
3. For each stop (in order): **Navigate** (opens Google Maps), **Call** the customer if needed, **I've arrived**.
4. **Delivered**: enter who received it, tick the confirmation, optional signature/photo, enter cash collected if any → **Save delivery**.
5. **Failed**: choose the reason (customer absent, wrong address…) → the office is alerted and will reschedule.
6. No network? Keep working — updates are saved on the phone and sent automatically when signal returns (an orange banner shows how many are waiting).
7. Optional: **Share my location** lets dispatch see the truck on the map during the trip.
8. **Report problem** for breakdowns, road blocks or safety issues.

## Inventory managers

- **Inventory → Receive stock** for every delivery from the supplier (with the delivery note reference).
- **Adjust** for damaged / lost cylinders or count corrections (reason required). Stock can never drop below what approved orders have reserved.
- *Physical* = in the depot · *Reserved* = promised to approved orders · *Available* = what customers can still order.
- Low-stock alerts appear in notifications.
- **Products**: prices and weights. Changing a price only affects new orders.

## Managers / administrators

- **Overview** and **Reports & analytics**: KPIs, trends, exports to Excel/PDF for any period.
- **Audit log**: who approved, verified, grouped, assigned and delivered — searchable by order number.
- **Users & roles**: create staff accounts, suspend leavers, reset passwords, adjust what each role may do.
- **Settings**: company details, branding, truck capacities, grouping distance, fees, hours, payment instructions, message templates.

## Customers (for your customer-support team)

- Customers register at the website, pin their location, order, choose a delivery window and track the order step by step.
- They pay by the method chosen and type in the transaction reference; finance verifies it.
- Invoices/receipts are downloadable from each order (these are commercial documents, not EBM tax invoices).
- Forgotten password: “Forgot password?” on the sign-in page (requires e-mail sending to be configured on the server).
