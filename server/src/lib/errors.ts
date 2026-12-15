export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown, code = 'BAD_REQUEST') =>
  new AppError(400, code, message, details);
export const unauthorized = (message = 'Please sign in to continue.', code = 'UNAUTHORIZED') => new AppError(401, code, message);
export const forbidden = (message = 'You do not have permission to perform this action.') =>
  new AppError(403, 'FORBIDDEN', message);
export const notFound = (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found.`);
export const conflict = (message: string, code = 'CONFLICT', details?: unknown) => new AppError(409, code, message, details);
export const unprocessable = (message: string, code = 'BUSINESS_RULE', details?: unknown) =>
  new AppError(422, code, message, details);

/** Maps PostgreSQL constraint violations to friendly business errors. */
export function translateDbError(err: unknown): AppError | null {
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = e?.code ?? e?.cause?.code;
  const constraint = e?.constraint ?? e?.cause?.constraint ?? '';
  if (code === '23505') {
    const map: Record<string, string> = {
      delivery_group_orders_one_active_uq: 'One or more orders already belong to another active delivery group.',
      deliveries_truck_open_uq: 'This truck is already booked on another open delivery.',
      deliveries_driver_open_uq: 'This driver is already assigned to another open delivery.',
      delivery_stops_order_active_uq: 'This order is already on another active delivery.',
      inventory_movements_delivery_once_uq: 'Stock for this delivery has already been deducted.',
      payments_provider_ref_uq: 'A payment with this transaction reference has already been recorded.',
      users_email_lower_uq: 'An account with this email address already exists.',
      users_phone_uq: 'An account with this phone number already exists.',
      trucks_registration_number_unique: 'A truck with this registration number already exists.',
      trucks_code_unique: 'A truck with this ID already exists.',
      products_sku_unique: 'A product with this SKU already exists.',
      drivers_license_number_unique: 'A driver with this licence number already exists.',
    };
    return conflict(map[constraint] ?? 'This record conflicts with an existing one.', 'DUPLICATE', { constraint });
  }
  if (code === '23514') {
    const map: Record<string, string> = {
      inventory_reserved_ck: 'Not enough stock available.',
      inventory_nonneg_ck: 'Stock cannot go below zero.',
      orders_amounts_ck: 'Payments cannot exceed the order total.',
      delivery_stops_outcome_ck: 'A delivery outcome must be recorded before completing a stop.',
    };
    return unprocessable(map[constraint] ?? 'The data violates a business rule.', 'CONSTRAINT', { constraint });
  }
  if (code === '23503') return unprocessable('A referenced record does not exist.', 'FOREIGN_KEY', { constraint });
  if (code === '40001' || code === '40P01') return conflict('The operation conflicted with another update. Please retry.', 'RETRY');
  return null;
}
