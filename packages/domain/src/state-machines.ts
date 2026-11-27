export const ORDER_STATUSES = ['pending_payment', 'paid', 'cancelled', 'expired', 'voided'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_CODE_STATUSES = ['pending', 'paid', 'expired', 'cancelled', 'voided'] as const;
export type PaymentCodeStatus = (typeof PAYMENT_CODE_STATUSES)[number];

const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending_payment: ['paid', 'cancelled', 'expired'],
  paid: ['voided'],
  cancelled: [],
  expired: [],
  voided: [],
};

const PAYMENT_CODE_TRANSITIONS: Record<PaymentCodeStatus, readonly PaymentCodeStatus[]> = {
  pending: ['paid', 'expired', 'cancelled'],
  paid: ['voided'],
  expired: [],
  cancelled: [],
  voided: [],
};

export function canTransitionOrder(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

export function canTransitionPaymentCode(from: PaymentCodeStatus, to: PaymentCodeStatus): boolean {
  return PAYMENT_CODE_TRANSITIONS[from].includes(to);
}

export function assertOrderTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransitionOrder(from, to)) {
    throw new Error(`Illegal order transition ${from} -> ${to}`);
  }
}

export function assertPaymentCodeTransition(from: PaymentCodeStatus, to: PaymentCodeStatus): void {
  if (!canTransitionPaymentCode(from, to)) {
    throw new Error(`Illegal payment code transition ${from} -> ${to}`);
  }
}
