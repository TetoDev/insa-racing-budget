import type { EntryStatus, RequestStatus } from "./constants";

export type RequestTransitionAction =
  | "approver_approve"
  | "approver_deny"
  | "approver_counter_propose"
  | "requestor_accept_counter"
  | "requestor_counter_argue"
  | "requestor_deny_counter"
  | "approver_select_option"
  | "approver_deny_stage2"
  | "approver_mark_bought"
  | "approver_update_order_fees"
  | "approver_cancel_order"
  | "approver_upload_invoice"
  | "requestor_withdraw";

const ALLOWED_TRANSITIONS: Record<
  RequestTransitionAction,
  { from: RequestStatus[]; to: RequestStatus | "same" }
> = {
  approver_approve: {
    from: ["pending_review"],
    to: "option_selection"
  },
  approver_deny: {
    from: ["pending_review"],
    to: "denied_archived"
  },
  approver_counter_propose: {
    from: ["pending_review"],
    to: "counter_proposed"
  },
  requestor_accept_counter: {
    from: ["counter_proposed"],
    to: "option_selection"
  },
  requestor_counter_argue: {
    from: ["counter_proposed"],
    to: "pending_review"
  },
  requestor_deny_counter: {
    from: ["counter_proposed"],
    to: "denied_archived"
  },
  approver_select_option: {
    from: ["option_selection"],
    to: "approved_to_buy"
  },
  approver_deny_stage2: {
    from: ["option_selection"],
    to: "denied_archived"
  },
  approver_mark_bought: {
    from: ["approved_to_buy"],
    to: "order"
  },
  approver_update_order_fees: {
    from: ["approved_to_buy", "order"],
    to: "same"
  },
  approver_cancel_order: {
    from: ["approved_to_buy", "order"],
    to: "order_cancelled_archived"
  },
  approver_upload_invoice: {
    from: ["approved_to_buy", "order"],
    to: "spending"
  },
  requestor_withdraw: {
    from: ["pending_review"],
    to: "withdrawn_archived"
  }
};

export function resolveRequestTransition(
  current: RequestStatus,
  action: RequestTransitionAction
): RequestStatus {
  const rule = ALLOWED_TRANSITIONS[action];
  if (!rule.from.includes(current)) {
    throw new Error(
      `Invalid workflow transition: cannot perform "${action}" when request is in "${current}" status.`
    );
  }
  return rule.to === "same" ? current : rule.to;
}

/** True for post-approval provisional items (both approved-to-buy and bought/ordered awaiting invoice). */
export function isProvisionalSpendingStatus(status: RequestStatus): boolean {
  return status === "approved_to_buy" || status === "order";
}

export function isRequestTerminal(status: RequestStatus): boolean {
  return (
    status === "spending" ||
    status === "denied_archived" ||
    status === "withdrawn_archived" ||
    status === "order_cancelled_archived"
  );
}

export const MAX_REQUEST_QUANTITY = 100_000;
export const MAX_MONEY_CENTS = 2_000_000_000;

/** Parses a positive whole-number quantity string or number; returns null if invalid. */
export function parseRequestQuantity(raw: string | number): number | null {
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 1 || raw > MAX_REQUEST_QUANTITY) return null;
    return raw;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_REQUEST_QUANTITY) return null;
  return parsed;
}

/** Multiplies unit price in integer Euro cents by quantity, guarding Postgres integer bounds. */
export function computeOptionTotalCents(unitPriceCents: number, quantity: number): number | null {
  if (
    !Number.isFinite(unitPriceCents) ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_REQUEST_QUANTITY
  ) {
    return null;
  }
  const total = Math.round(unitPriceCents) * quantity;
  if (!Number.isSafeInteger(total) || total < 0 || total > MAX_MONEY_CENTS) {
    return null;
  }
  return total;
}

export function computeOrderTotalCents(req: {
  selectedOptionPriceCents: number | null;
  shippingCents: number;
  importFeeCents: number;
  finalAmountCents: number | null;
  status: RequestStatus;
}): number {
  if (req.status === "spending" && req.finalAmountCents !== null) {
    return req.finalAmountCents;
  }
  const base = req.selectedOptionPriceCents ?? 0;
  return base + req.shippingCents + req.importFeeCents;
}

export function canTransitionEntry(
  current: EntryStatus,
  action: "confirm_with_invoice" | "cancel"
): EntryStatus {
  if (current !== "provisional") {
    throw new Error(`Cannot ${action} an entry that is already "${current}".`);
  }
  return action === "confirm_with_invoice" ? "confirmed" : "cancelled";
}
