/**
 * Translated labels for the shared enumerations (order status, payment status…).
 * Falls back to the English label from @jgo/shared if a translation is missing.
 */
import * as S from '@jgo/shared';
import { tMaybe } from '../i18n';

function make<T extends string>(group: string, english: Record<string, string>) {
  return (value: T | string | null | undefined): string => {
    if (!value) return '—';
    return tMaybe(`enum.${group}.${value}`) ?? english[value] ?? String(value);
  };
}

export const orderStatusLabel = make<S.OrderStatus>('orderStatus', S.ORDER_STATUS_LABELS);
export const paymentStatusLabel = make<S.PaymentStatus>('paymentStatus', S.PAYMENT_STATUS_LABELS);
export const paymentRecordStatusLabel = make<S.PaymentRecordStatus>('paymentRecordStatus', S.PAYMENT_RECORD_STATUS_LABELS);
export const paymentMethodKindLabel = make<S.PaymentMethodKind>('paymentMethodKind', S.PAYMENT_METHOD_KIND_LABELS);
export const groupStatusLabel = make<S.GroupStatus>('groupStatus', S.GROUP_STATUS_LABELS);
export const deliveryStatusLabel = make<S.DeliveryStatus>('deliveryStatus', S.DELIVERY_STATUS_LABELS);
export const stopStatusLabel = make<S.StopStatus>('stopStatus', S.STOP_STATUS_LABELS);
export const inventoryMovementLabel = make<S.InventoryMovementType>('inventoryMovement', S.INVENTORY_MOVEMENT_LABELS);
export const failureReasonLabel = make<S.FailureReason>('failureReason', S.FAILURE_REASON_LABELS);
export const roleLabel = make<S.RoleCode>('role', S.ROLE_LABELS);
export const customerTypeLabel = make<S.CustomerType>('customerType', { INDIVIDUAL: 'Individual', BUSINESS: 'Business' });
export const verificationLabel = make<S.VerificationStatus>('verification', { UNVERIFIED: 'Unverified', VERIFIED: 'Verified' });
export const issueCategoryLabel = make<S.IssueCategory>('issueCategory', { VEHICLE: 'Vehicle', ROAD: 'Road', CUSTOMER: 'Customer', PRODUCT: 'Product', SAFETY: 'Safety', OTHER: 'Other' });

/** [value, label] pairs for a select, in the enum's order. */
export const optionsOf = <T extends string>(values: readonly T[], label: (v: T) => string) => values.map((v) => [v, label(v)] as const);

/** One line of an order's history (status changes, payments, WhatsApp, customer confirmations). */
export function historyLabel(h: { field: string; toValue: string }): string {
  switch (h.field) {
    case 'PAYMENT':
      return tMaybe('history.payment', { status: paymentStatusLabel(h.toValue) }) ?? paymentStatusLabel(h.toValue);
    case 'WHATSAPP':
      return tMaybe('history.whatsappSent') ?? 'Sent on WhatsApp';
    case 'CUSTOMER':
      return tMaybe('history.customerConfirmed') ?? 'Customer confirmed receipt';
    case 'CLASSIFICATION':
      return tMaybe(`enum.classification.${h.toValue}`) ?? h.toValue;
    default:
      return orderStatusLabel(h.toValue);
  }
}
