import { describe, expect, it } from "vitest";
import { REQUEST_STATUSES } from "~/lib/constants";
import { getDictionary } from "~/lib/i18n";
import {
  ACTIVE_KANBAN_COLUMNS,
  ALL_REQUEST_KANBAN_COLUMNS,
  ORDERS_KANBAN_COLUMNS,
  getAvailableKanbanMoves,
  getRequestKanbanColumn,
  resolveKanbanDrop,
  summarizeKanbanColumnMoney
} from "~/lib/kanban";
import { resolveRequestTransition } from "~/lib/workflow";

describe("Kanban categorization & interactive drag transitions", () => {
  it("maps every RequestStatus cleanly into its Kanban column", () => {
    expect(ACTIVE_KANBAN_COLUMNS).toEqual([
      "pending_review",
      "counter_proposed",
      "option_selection",
      "approved_to_buy",
      "order"
    ]);
    expect(ORDERS_KANBAN_COLUMNS).toEqual(["approved_to_buy", "order"]);
    expect(ALL_REQUEST_KANBAN_COLUMNS).toContain("spending");
    expect(ALL_REQUEST_KANBAN_COLUMNS).toContain("archived");

    expect(getRequestKanbanColumn("pending_review")).toBe("pending_review");
    expect(getRequestKanbanColumn("approved_to_buy")).toBe("approved_to_buy");
    expect(getRequestKanbanColumn("order")).toBe("order");
    expect(getRequestKanbanColumn("spending")).toBe("spending");
    expect(getRequestKanbanColumn("denied_archived")).toBe("archived");
    expect(getRequestKanbanColumn("withdrawn_archived")).toBe("archived");
    expect(getRequestKanbanColumn("order_cancelled_archived")).toBe("archived");
  });

  it("blocks all moves on archived seasons or for viewer / unrelated users", () => {
    for (const status of REQUEST_STATUSES) {
      expect(
        getAvailableKanbanMoves({
          userId: "u-master",
          role: "master",
          seasonActive: false,
          status,
          creatorId: "u-req",
          hasApproverResponse: false
        })
      ).toEqual([]);

      expect(
        getAvailableKanbanMoves({
          userId: "u-viewer",
          role: "viewer",
          seasonActive: true,
          status,
          creatorId: "u-viewer",
          hasApproverResponse: false
        })
      ).toEqual([]);
    }

    // Requestor cannot withdraw another member's pending request or already-responded request
    expect(
      getAvailableKanbanMoves({
        userId: "u-req-2",
        role: "requestor",
        seasonActive: true,
        status: "pending_review",
        creatorId: "u-req-1",
        hasApproverResponse: false
      })
    ).toEqual([]);

    expect(
      getAvailableKanbanMoves({
        userId: "u-req-1",
        role: "requestor",
        seasonActive: true,
        status: "pending_review",
        creatorId: "u-req-1",
        hasApproverResponse: true
      })
    ).toEqual([]);
  });

  it("resolves valid workflow moves by role and rejects out-of-stage drops", () => {
    // Requestor on own unreviewed pending_review: only withdraw -> archived
    expect(
      resolveKanbanDrop({
        userId: "u-req",
        role: "requestor",
        seasonActive: true,
        status: "pending_review",
        creatorId: "u-req",
        hasApproverResponse: false,
        targetColumn: "archived"
      })?.action
    ).toBe("requestor_withdraw");
    expect(
      resolveKanbanDrop({
        userId: "u-req",
        role: "requestor",
        seasonActive: true,
        status: "pending_review",
        creatorId: "u-req",
        hasApproverResponse: false,
        targetColumn: "option_selection"
      })
    ).toBeNull();

    // Requestor on counter_proposed
    expect(
      resolveKanbanDrop({
        userId: "u-req",
        role: "requestor",
        seasonActive: true,
        status: "counter_proposed",
        creatorId: "u-req",
        hasApproverResponse: true,
        targetColumn: "option_selection"
      })?.action
    ).toBe("requestor_accept_counter");

    // Approver Stage 2 option selection -> approved_to_buy requires option_select modal
    const stage2Move = resolveKanbanDrop({
      userId: "u-app",
      role: "approver",
      seasonActive: true,
      status: "option_selection",
      creatorId: "u-req",
      hasApproverResponse: true,
      targetColumn: "approved_to_buy"
    });
    expect(stage2Move?.action).toBe("approver_select_option");
    expect(stage2Move?.inputMode).toBe("option_select");

    // Approver moving approved_to_buy -> order uses mark_bought, or -> spending directly uses upload_invoice
    const buyMove = resolveKanbanDrop({
      userId: "u-app",
      role: "approver",
      seasonActive: true,
      status: "approved_to_buy",
      creatorId: "u-req",
      hasApproverResponse: true,
      targetColumn: "order"
    });
    expect(buyMove?.action).toBe("approver_mark_bought");
    expect(buyMove?.inputMode).toBe("mark_bought");

    const directInvoice = resolveKanbanDrop({
      userId: "u-app",
      role: "approver",
      seasonActive: true,
      status: "approved_to_buy",
      creatorId: "u-req",
      hasApproverResponse: true,
      targetColumn: "spending"
    });
    expect(directInvoice?.action).toBe("approver_upload_invoice");
    expect(directInvoice?.inputMode).toBe("upload_invoice");

    // Invalid backward or same-column drops return null
    expect(
      resolveKanbanDrop({
        userId: "u-app",
        role: "approver",
        seasonActive: true,
        status: "order",
        creatorId: "u-req",
        hasApproverResponse: true,
        targetColumn: "order"
      })
    ).toBeNull();
    expect(
      resolveKanbanDrop({
        userId: "u-app",
        role: "approver",
        seasonActive: true,
        status: "order",
        creatorId: "u-req",
        hasApproverResponse: true,
        targetColumn: "approved_to_buy"
      })
    ).toBeNull();
  });

  it("keeps every Kanban move synchronized with resolveRequestTransition and EN/FR labels", () => {
    const enDict = getDictionary("en");
    const frDict = getDictionary("fr");

    for (const role of ["requestor", "approver", "master"] as const) {
      for (const status of REQUEST_STATUSES) {
        const moves = getAvailableKanbanMoves({
          userId: "u-1",
          role,
          seasonActive: true,
          status,
          creatorId: "u-1",
          hasApproverResponse: false
        });
        for (const m of moves) {
          const next = resolveRequestTransition(status, m.action);
          expect(next).toBe(m.targetStatus);
          expect(getRequestKanbanColumn(next)).toBe(m.targetColumn);
          expect(enDict.kanban.columns[m.targetColumn].length).toBeGreaterThan(0);
          expect(frDict.kanban.columns[m.targetColumn].length).toBeGreaterThan(0);
          expect(enDict.kanban.moveActionLabel(m.action)).not.toBe(m.action);
          expect(frDict.kanban.moveActionLabel(m.action)).not.toBe(m.action);
        }
      }
    }
  });

  it("summarizes committed vs estimated column EUR totals accurately", () => {
    const pendingSum = summarizeKanbanColumnMoney("pending_review", [
      { effectiveTotalCents: null, minPriceCents: 12_000 },
      { effectiveTotalCents: null, minPriceCents: 8_000 }
    ]);
    expect(pendingSum).toEqual({ totalCents: 20_000, isCommitted: false });

    const boughtSum = summarizeKanbanColumnMoney("order", [
      { effectiveTotalCents: 45_000, minPriceCents: 40_000 },
      { effectiveTotalCents: 15_000, minPriceCents: 15_000 }
    ]);
    expect(boughtSum).toEqual({ totalCents: 60_000, isCommitted: true });
  });
});
