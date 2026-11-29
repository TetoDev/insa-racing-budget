import type { RequestStatus, UserRole } from "./constants";
import {
  canEditOrWithdrawUnreviewedRequest,
  canRespondToCounterProposition,
  canReviewRequest,
  canSelectOptionOrManageOrder
} from "./permissions";
import type { RequestTransitionAction } from "./workflow";

export type KanbanColumnId =
  | "pending_review"
  | "counter_proposed"
  | "option_selection"
  | "approved_to_buy"
  | "order"
  | "spending"
  | "archived";

export const ACTIVE_KANBAN_COLUMNS: readonly KanbanColumnId[] = [
  "pending_review",
  "counter_proposed",
  "option_selection",
  "approved_to_buy",
  "order"
];

export const ORDERS_KANBAN_COLUMNS: readonly KanbanColumnId[] = [
  "approved_to_buy",
  "order"
];

export const ALL_REQUEST_KANBAN_COLUMNS: readonly KanbanColumnId[] = [
  "pending_review",
  "counter_proposed",
  "option_selection",
  "approved_to_buy",
  "order",
  "spending",
  "archived"
];

export function getRequestKanbanColumn(status: RequestStatus): KanbanColumnId {
  if (
    status === "denied_archived" ||
    status === "withdrawn_archived" ||
    status === "order_cancelled_archived"
  ) {
    return "archived";
  }
  return status;
}

export type KanbanInputMode =
  | "comment_required"
  | "comment_optional"
  | "option_select"
  | "mark_bought"
  | "upload_invoice";

export interface KanbanTransitionOption {
  action: RequestTransitionAction;
  targetColumn: KanbanColumnId;
  targetStatus: RequestStatus;
  inputMode: KanbanInputMode;
  buttonTone: "sky" | "amber" | "emerald" | "violet" | "orange" | "rose" | "slate";
}

/**
 * Returns every workflow move the given user can validly execute from a card's current status.
 * Enforces season mutability, RBAC permissions, and Stage 1/2/3 workflow rules consistently
 * with `resolveRequestTransition`.
 */
export function getAvailableKanbanMoves(params: {
  userId: string;
  role: UserRole | null | undefined;
  seasonActive: boolean;
  status: RequestStatus;
  creatorId: string;
  hasApproverResponse: boolean;
}): KanbanTransitionOption[] {
  if (!params.seasonActive || !params.role || params.role === "viewer") {
    return [];
  }

  const moves: KanbanTransitionOption[] = [];

  if (params.status === "pending_review") {
    if (canReviewRequest(params.role)) {
      moves.push({
        action: "approver_approve",
        targetColumn: "option_selection",
        targetStatus: "option_selection",
        inputMode: "comment_required",
        buttonTone: "emerald"
      });
      moves.push({
        action: "approver_counter_propose",
        targetColumn: "counter_proposed",
        targetStatus: "counter_proposed",
        inputMode: "comment_required",
        buttonTone: "amber"
      });
      moves.push({
        action: "approver_deny",
        targetColumn: "archived",
        targetStatus: "denied_archived",
        inputMode: "comment_required",
        buttonTone: "rose"
      });
    } else if (
      canEditOrWithdrawUnreviewedRequest({
        role: params.role,
        userId: params.userId,
        creatorId: params.creatorId,
        status: params.status,
        hasApproverResponse: params.hasApproverResponse
      })
    ) {
      moves.push({
        action: "requestor_withdraw",
        targetColumn: "archived",
        targetStatus: "withdrawn_archived",
        inputMode: "comment_optional",
        buttonTone: "slate"
      });
    }
  } else if (params.status === "counter_proposed") {
    if (
      canRespondToCounterProposition({
        role: params.role,
        userId: params.userId,
        creatorId: params.creatorId,
        status: params.status
      })
    ) {
      moves.push({
        action: "requestor_accept_counter",
        targetColumn: "option_selection",
        targetStatus: "option_selection",
        inputMode: "comment_optional",
        buttonTone: "emerald"
      });
      moves.push({
        action: "requestor_counter_argue",
        targetColumn: "pending_review",
        targetStatus: "pending_review",
        inputMode: "comment_required",
        buttonTone: "amber"
      });
      moves.push({
        action: "requestor_deny_counter",
        targetColumn: "archived",
        targetStatus: "denied_archived",
        inputMode: "comment_optional",
        buttonTone: "rose"
      });
    }
  } else if (params.status === "option_selection") {
    if (canSelectOptionOrManageOrder(params.role)) {
      moves.push({
        action: "approver_select_option",
        targetColumn: "approved_to_buy",
        targetStatus: "approved_to_buy",
        inputMode: "option_select",
        buttonTone: "violet"
      });
      moves.push({
        action: "approver_deny_stage2",
        targetColumn: "archived",
        targetStatus: "denied_archived",
        inputMode: "comment_required",
        buttonTone: "rose"
      });
    }
  } else if (params.status === "approved_to_buy") {
    if (canSelectOptionOrManageOrder(params.role)) {
      moves.push({
        action: "approver_mark_bought",
        targetColumn: "order",
        targetStatus: "order",
        inputMode: "mark_bought",
        buttonTone: "orange"
      });
      moves.push({
        action: "approver_upload_invoice",
        targetColumn: "spending",
        targetStatus: "spending",
        inputMode: "upload_invoice",
        buttonTone: "emerald"
      });
      moves.push({
        action: "approver_cancel_order",
        targetColumn: "archived",
        targetStatus: "order_cancelled_archived",
        inputMode: "comment_required",
        buttonTone: "rose"
      });
    }
  } else if (params.status === "order") {
    if (canSelectOptionOrManageOrder(params.role)) {
      moves.push({
        action: "approver_upload_invoice",
        targetColumn: "spending",
        targetStatus: "spending",
        inputMode: "upload_invoice",
        buttonTone: "emerald"
      });
      moves.push({
        action: "approver_cancel_order",
        targetColumn: "archived",
        targetStatus: "order_cancelled_archived",
        inputMode: "comment_required",
        buttonTone: "rose"
      });
    }
  }

  return moves;
}

/** Resolves dropping a card onto `targetColumn`, returning null when not allowed. */
export function resolveKanbanDrop(params: {
  userId: string;
  role: UserRole | null | undefined;
  seasonActive: boolean;
  status: RequestStatus;
  creatorId: string;
  hasApproverResponse: boolean;
  targetColumn: KanbanColumnId;
}): KanbanTransitionOption | null {
  if (getRequestKanbanColumn(params.status) === params.targetColumn) {
    return null;
  }
  const available = getAvailableKanbanMoves(params);
  return available.find(m => m.targetColumn === params.targetColumn) ?? null;
}

export interface KanbanMoneySummary {
  totalCents: number;
  isCommitted: boolean;
}

/**
 * Summarizes EUR value in a Kanban column cleanly, distinguishing committed/final totals
 * from unapproved minimum estimates.
 */
export function summarizeKanbanColumnMoney(
  columnId: KanbanColumnId,
  items: ReadonlyArray<{
    effectiveTotalCents: number | null;
    minPriceCents: number;
  }>
): KanbanMoneySummary {
  if (columnId === "approved_to_buy" || columnId === "order" || columnId === "spending") {
    return {
      totalCents: items.reduce((sum, item) => sum + (item.effectiveTotalCents ?? item.minPriceCents), 0),
      isCommitted: true
    };
  }
  return {
    totalCents: items.reduce(
      (sum, item) => sum + (item.effectiveTotalCents ?? item.minPriceCents),
      0
    ),
    isCommitted: false
  };
}
