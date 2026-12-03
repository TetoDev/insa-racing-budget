import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import {
  DEPARTMENTS,
  ENTRY_CATEGORIES,
  ENTRY_STATUSES,
  RATE_PERIODS,
  REQUEST_STATUSES,
  type ApiScope
} from "~/lib/constants";
import { canRoleUseScope, type ApiAuthContext } from "./api-keys";
import {
  getApiCorsHeaders,
  handleApiCancelEntry,
  handleApiCancelOrder,
  handleApiCommentRequest,
  handleApiConfirmEntry,
  handleApiCreateEntry,
  handleApiCreateRequest,
  handleApiDeleteEntry,
  handleApiDeleteRequest,
  handleApiFinalizeInvoice,
  handleApiGetBudget,
  handleApiGetEntry,
  handleApiGetIdentity,
  handleApiGetRequest,
  handleApiListAuditLogs,
  handleApiListEntries,
  handleApiListRequests,
  handleApiListSeasons,
  handleApiListUsers,
  handleApiMarkRequestBought,
  handleApiPatchEntry,
  handleApiPatchRequest,
  handleApiRespondCounter,
  handleApiReviewRequest,
  handleApiSelectOption,
  handleApiUpdateDepartmentBudgets,
  handleApiUpdateOrderFees,
  handleApiWithdrawRequest
} from "./mistral-api";

export const SUPPORTED_MCP_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"] as const;

type JsonSchema = Record<string, unknown>;

export interface McpToolDefinition {
  name: string;
  description: string;
  requiredScope: ApiScope;
  inputSchema: JsonSchema;
  execute: (auth: ApiAuthContext, args: Record<string, unknown>) => Promise<unknown>;
}

const departmentEnum = DEPARTMENTS.map(d => d.id);
const entryCategoryEnum = ENTRY_CATEGORIES.map(c => c.id);

const base64FileJsonSchema: JsonSchema = {
  type: "object",
  properties: {
    filename: { type: "string", description: "Filename with extension, e.g. invoice.pdf" },
    contentBase64: { type: "string", description: "Base64-encoded file bytes" },
    mimeType: { type: "string", description: "Optional MIME type" }
  },
  required: ["filename", "contentBase64"]
};

const buyingOptionJsonSchema: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string", description: "Existing option UUID (optional when creating/updating)" },
    clientKey: { type: "string", description: "Optional client key for selection matching" },
    label: { type: "string", description: "Supplier or buying option label" },
    productUrl: { type: "string", description: "Optional http:// or https:// product link" },
    unitPriceEur: {
      type: "string",
      description: "Unit price in EUR TTC as a decimal string (e.g. '49.50')"
    },
    drawbacks: { type: "string", description: "Drawbacks or lead time notes" },
    notes: { type: "string", description: "Optional extra notes" }
  },
  required: ["label", "unitPriceEur"]
};

const eurSchema: JsonSchema = {
  type: "string",
  description: "Decimal amount in EUR TTC (e.g. '125.50')"
};

function strArg(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(`Missing required string argument "${key}".`);
  }
  return val.trim();
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "get_api_identity",
    description:
      "Inspect the current API key's granted scopes, linked INSA Racing team member, and active season.",
    requiredScope: "read",
    inputSchema: { type: "object", properties: {} },
    execute: auth => handleApiGetIdentity(auth)
  },
  {
    name: "list_seasons",
    description: "List all Formula Student budget seasons and identify which season is active.",
    requiredScope: "read",
    inputSchema: { type: "object", properties: {} },
    execute: auth => handleApiListSeasons(auth)
  },
  {
    name: "list_team_members",
    description: "List team members (ids, names, titles, roles, statuses).",
    requiredScope: "read",
    inputSchema: { type: "object", properties: {} },
    execute: auth => handleApiListUsers(auth)
  },
  {
    name: "list_audit_logs",
    description: "Query global immutable audit logs filtered by season, action, search text, or limit.",
    requiredScope: "read",
    inputSchema: {
      type: "object",
      properties: {
        seasonId: { type: "string", description: "Season UUID, year code (e.g. 26), or 'all'" },
        action: { type: "string" },
        search: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 250, default: 100 }
      }
    },
    execute: (auth, args) => handleApiListAuditLogs(auth, args)
  },
  {
    name: "get_budget_summary",
    description:
      "Get the complete season budget snapshot: cash left, projected balance, department breakdown, spendings, provisional orders, and money entries.",
    requiredScope: "read",
    inputSchema: {
      type: "object",
      properties: {
        seasonId: { type: "string", description: "Season UUID, year code (e.g. 26), or 'active'" },
        periodUnit: { type: "string", enum: [...RATE_PERIODS], default: "month" },
        fromDate: { type: "string", description: "Optional YYYY-MM-DD start filter" },
        toDate: { type: "string", description: "Optional YYYY-MM-DD end filter" },
        includeSpendings: { type: "boolean", default: true },
        includeEntries: { type: "boolean", default: true }
      }
    },
    execute: (auth, args) => handleApiGetBudget(auth, args)
  },
  {
    name: "update_department_budgets",
    description: "Set or update budget allocations (envelopes in EUR) per department for a season.",
    requiredScope: "manage_entries",
    inputSchema: {
      type: "object",
      properties: {
        seasonId: { type: "string", description: "Season UUID, year code, or 'active'" },
        allocations: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              department: { type: "string", enum: departmentEnum },
              allocatedEur: eurSchema
            },
            required: ["department", "allocatedEur"]
          }
        }
      },
      required: ["allocations"]
    },
    execute: (auth, args) => handleApiUpdateDepartmentBudgets(auth, args)
  },
  {
    name: "list_requests",
    description:
      "List and search purchase requests / items in a season by department, workflow status, or keyword.",
    requiredScope: "read",
    inputSchema: {
      type: "object",
      properties: {
        seasonId: { type: "string", description: "Season UUID, year code (e.g. 26), or 'active'" },
        department: { type: "string", enum: ["all", ...departmentEnum], default: "all" },
        status: {
          type: "string",
          enum: ["all", "archived", ...REQUEST_STATUSES],
          default: "all"
        },
        search: { type: "string", description: "Search request code, title, car system, or text" }
      }
    },
    execute: (auth, args) => handleApiListRequests(auth, args)
  },
  {
    name: "get_request",
    description:
      "Get complete details, buying options, attachments, and timeline of a single purchase request/item by UUID or code (e.g. '26-AERO-001').",
    requiredScope: "read",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or human code like 26-AERO-001" }
      },
      required: ["id"]
    },
    execute: (auth, args) => handleApiGetRequest(auth, strArg(args, "id"))
  },
  {
    name: "create_request",
    description:
      "Create a new purchase request / item in the active season with 1 to 12 buying options.",
    requiredScope: "write_requests",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Item/request name (3-140 chars)" },
        quantity: { type: "integer", minimum: 1, maximum: 100000, default: 1 },
        department: { type: "string", enum: departmentEnum },
        carSystem: {
          type: "string",
          description: "Vehicle subsystem or area, e.g. 'Aerodynamics / Rear Wing'"
        },
        explanation: { type: "string", description: "Technical justification & purpose" },
        options: {
          type: "array",
          minItems: 1,
          maxItems: 12,
          items: buyingOptionJsonSchema
        },
        photos: { type: "array", items: base64FileJsonSchema },
        documents: { type: "array", items: base64FileJsonSchema }
      },
      required: ["title", "department", "carSystem", "explanation", "options"]
    },
    execute: (auth, args) => handleApiCreateRequest(auth, args)
  },
  {
    name: "update_request",
    description:
      "Modify an unreviewed purchase request (before approver review). Only fields provided are updated.",
    requiredScope: "write_requests",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code (e.g. 26-AERO-001)" },
        title: { type: "string" },
        quantity: { type: "integer", minimum: 1, maximum: 100000 },
        carSystem: { type: "string" },
        explanation: { type: "string" },
        options: { type: "array", minItems: 1, maxItems: 12, items: buyingOptionJsonSchema }
      },
      required: ["id"]
    },
    execute: (auth, args) => {
      const { id: _, ...rest } = args;
      return handleApiPatchRequest(auth, strArg(args, "id"), { ...rest, mode: "unreviewed" });
    }
  },
  {
    name: "master_update_request",
    description:
      "Master-only partial or full update of ANY existing request/item field, status, department, quantity, options, fees, or final invoiced amount.",
    requiredScope: "master",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code (e.g. 26-AERO-001)" },
        requestCode: { type: "string" },
        department: { type: "string", enum: departmentEnum },
        carSystem: { type: "string" },
        quantity: { type: "integer", minimum: 1, maximum: 100000 },
        title: { type: "string" },
        explanation: { type: "string" },
        status: { type: "string", enum: [...REQUEST_STATUSES] },
        selectedOptionId: {
          type: "string",
          description: "Selected buying option UUID (or empty string to clear)"
        },
        selectedOptionPriceEur: {
          type: "string",
          description: "Selected base total EUR string (or empty string to clear)"
        },
        shippingEur: eurSchema,
        importFeeEur: eurSchema,
        finalAmountEur: {
          type: "string",
          description: "Final invoiced EUR amount string (or empty string to clear)"
        },
        options: { type: "array", minItems: 1, maxItems: 20, items: buyingOptionJsonSchema },
        editReason: { type: "string", description: "Reason logged in timeline & audit log" }
      },
      required: ["id"]
    },
    execute: (auth, args) => {
      const { id: _, ...rest } = args;
      return handleApiPatchRequest(auth, strArg(args, "id"), { ...rest, mode: "master" });
    }
  },
  {
    name: "master_delete_request",
    description:
      "Permanently delete a purchase request / item and its attachments from the database (Master only).",
    requiredScope: "master",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        reason: { type: "string", description: "Audit log deletion reason" }
      },
      required: ["id"]
    },
    execute: (auth, args) =>
      handleApiDeleteRequest(auth, strArg(args, "id"), { reason: args.reason })
  },
  {
    name: "comment_request",
    description: "Post a discussion comment on a purchase request.",
    requiredScope: "write_requests",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        comment: { type: "string", minLength: 1 }
      },
      required: ["id", "comment"]
    },
    execute: (auth, args) =>
      handleApiCommentRequest(auth, strArg(args, "id"), { comment: args.comment })
  },
  {
    name: "withdraw_request",
    description: "Withdraw an unreviewed request before an approver has reviewed it.",
    requiredScope: "write_requests",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        reason: { type: "string" }
      },
      required: ["id"]
    },
    execute: (auth, args) =>
      handleApiWithdrawRequest(auth, strArg(args, "id"), { reason: args.reason })
  },
  {
    name: "review_request",
    description:
      "Approver Stage 1 review of a pending request: approve (moves to option_selection), deny, or counter_propose.",
    requiredScope: "approve",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        decision: { type: "string", enum: ["approve", "deny", "counter_propose"] },
        comment: { type: "string", minLength: 1, description: "Review justification" }
      },
      required: ["id", "decision", "comment"]
    },
    execute: (auth, args) =>
      handleApiReviewRequest(auth, strArg(args, "id"), {
        decision: args.decision,
        comment: args.comment
      })
  },
  {
    name: "respond_counter_proposition",
    description:
      "Requestor response to a counter-proposal: accept (moves to option_selection), counter_argue (back to pending_review), or deny.",
    requiredScope: "write_requests",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        decision: { type: "string", enum: ["accept", "counter_argue", "deny"] },
        comment: { type: "string" }
      },
      required: ["id", "decision"]
    },
    execute: (auth, args) =>
      handleApiRespondCounter(auth, strArg(args, "id"), {
        decision: args.decision,
        comment: args.comment
      })
  },
  {
    name: "select_request_option",
    description:
      "Approver Stage 2 selection on an option_selection request: confirm_option (moves to approved_to_buy) or deny. Pass optionId or 0-based optionIndex.",
    requiredScope: "approve",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        decision: { type: "string", enum: ["confirm_option", "deny"] },
        optionId: { type: "string", description: "UUID of the chosen buying option" },
        optionIndex: {
          type: "integer",
          minimum: 0,
          description: "0-based option index if optionId is omitted"
        },
        comment: { type: "string" }
      },
      required: ["id", "decision"]
    },
    execute: (auth, args) =>
      handleApiSelectOption(auth, strArg(args, "id"), {
        decision: args.decision,
        optionId: args.optionId,
        optionIndex: args.optionIndex,
        comment: args.comment
      })
  },
  {
    name: "mark_request_bought",
    description:
      "Mark an approved_to_buy request as bought / ordered (moves to 'order' awaiting final invoice) with optional shipping/import fees.",
    requiredScope: "approve",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        shippingEur: eurSchema,
        importFeeEur: eurSchema,
        comment: { type: "string" },
        proofFiles: { type: "array", items: base64FileJsonSchema }
      },
      required: ["id"]
    },
    execute: (auth, args) =>
      handleApiMarkRequestBought(auth, strArg(args, "id"), {
        shippingEur: args.shippingEur,
        importFeeEur: args.importFeeEur,
        comment: args.comment,
        proofFiles: args.proofFiles
      })
  },
  {
    name: "update_order_fees",
    description: "Update shipping and import/customs fees on an approved_to_buy or ordered item.",
    requiredScope: "approve",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        shippingEur: eurSchema,
        importFeeEur: eurSchema,
        comment: { type: "string" },
        proofFiles: { type: "array", items: base64FileJsonSchema }
      },
      required: ["id", "shippingEur", "importFeeEur"]
    },
    execute: (auth, args) =>
      handleApiUpdateOrderFees(auth, strArg(args, "id"), {
        shippingEur: args.shippingEur,
        importFeeEur: args.importFeeEur,
        comment: args.comment,
        proofFiles: args.proofFiles
      })
  },
  {
    name: "cancel_order",
    description: "Cancel an active approved_to_buy or ordered request and archive it.",
    requiredScope: "approve",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        reason: { type: "string", minLength: 1 }
      },
      required: ["id", "reason"]
    },
    execute: (auth, args) =>
      handleApiCancelOrder(auth, strArg(args, "id"), { reason: args.reason })
  },
  {
    name: "finalize_request_invoice",
    description:
      "Upload an invoice (base64 PDF/image) to finalize an active order as final spending.",
    requiredScope: "approve",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Request UUID or code" },
        invoiceFile: base64FileJsonSchema,
        finalAmountEur: eurSchema,
        comment: { type: "string" }
      },
      required: ["id", "invoiceFile"]
    },
    execute: (auth, args) =>
      handleApiFinalizeInvoice(auth, strArg(args, "id"), {
        invoiceFile: args.invoiceFile,
        finalAmountEur: args.finalAmountEur,
        comment: args.comment
      })
  },
  {
    name: "list_entries",
    description:
      "List money/funding entries (grants, sponsorships, INSA, FSDIE, donors, partnerships) in a season.",
    requiredScope: "read",
    inputSchema: {
      type: "object",
      properties: {
        seasonId: { type: "string", description: "Season UUID, year code, or 'active'" },
        status: { type: "string", enum: ["all", ...ENTRY_STATUSES], default: "all" },
        category: { type: "string", enum: ["all", ...entryCategoryEnum], default: "all" },
        search: { type: "string" }
      }
    },
    execute: (auth, args) => handleApiListEntries(auth, args)
  },
  {
    name: "get_entry",
    description:
      "Get full details, attachments, and chronological timeline for a money entry by UUID or code (e.g. '26-ENT-001').",
    requiredScope: "read",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Entry UUID or code (e.g. 26-ENT-001)" }
      },
      required: ["id"]
    },
    execute: (auth, args) => handleApiGetEntry(auth, strArg(args, "id"))
  },
  {
    name: "create_entry",
    description:
      "Add a new money/funding entry (provisional by default, or immediately confirmed if invoiceFile is supplied).",
    requiredScope: "manage_entries",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Funding title / donor / sponsor" },
        category: { type: "string", enum: entryCategoryEnum },
        amountEur: eurSchema,
        entryDate: { type: "string", description: "YYYY-MM-DD" },
        comment: { type: "string" },
        supportingFiles: { type: "array", items: base64FileJsonSchema },
        invoiceFile: base64FileJsonSchema
      },
      required: ["title", "category", "amountEur", "entryDate", "comment"]
    },
    execute: (auth, args) => handleApiCreateEntry(auth, args)
  },
  {
    name: "update_provisional_entry",
    description: "Modify a provisional money entry before it is confirmed or cancelled.",
    requiredScope: "manage_entries",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Entry UUID or code" },
        title: { type: "string" },
        category: { type: "string", enum: entryCategoryEnum },
        amountEur: eurSchema,
        entryDate: { type: "string", description: "YYYY-MM-DD" },
        comment: { type: "string" }
      },
      required: ["id"]
    },
    execute: (auth, args) => {
      const { id: _, ...rest } = args;
      return handleApiPatchEntry(auth, strArg(args, "id"), { ...rest, mode: "provisional" });
    }
  },
  {
    name: "master_update_entry",
    description:
      "Master-only partial or full update of ANY money entry field, status, initial/confirmed amount, or date.",
    requiredScope: "master",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Entry UUID or code" },
        entryCode: { type: "string" },
        title: { type: "string" },
        category: { type: "string", enum: entryCategoryEnum },
        status: { type: "string", enum: [...ENTRY_STATUSES] },
        amountEur: eurSchema,
        initialAmountEur: eurSchema,
        confirmedAmountEur: {
          type: "string",
          description: "Confirmed EUR amount string (or empty string to clear)"
        },
        entryDate: { type: "string", description: "YYYY-MM-DD" },
        comment: { type: "string" },
        editReason: { type: "string" }
      },
      required: ["id"]
    },
    execute: (auth, args) => {
      const { id: _, ...rest } = args;
      return handleApiPatchEntry(auth, strArg(args, "id"), { ...rest, mode: "master" });
    }
  },
  {
    name: "master_delete_entry",
    description: "Permanently remove a money entry from the database (Master only).",
    requiredScope: "master",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Entry UUID or code" },
        reason: { type: "string", description: "Audit log deletion reason" }
      },
      required: ["id"]
    },
    execute: (auth, args) =>
      handleApiDeleteEntry(auth, strArg(args, "id"), { reason: args.reason })
  },
  {
    name: "confirm_entry",
    description:
      "Confirm a provisional money entry with an invoice/proof file (base64) and optional confirmed amount.",
    requiredScope: "manage_entries",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Entry UUID or code" },
        invoiceFile: base64FileJsonSchema,
        confirmedAmountEur: eurSchema,
        comment: { type: "string" }
      },
      required: ["id", "invoiceFile"]
    },
    execute: (auth, args) =>
      handleApiConfirmEntry(auth, strArg(args, "id"), {
        invoiceFile: args.invoiceFile,
        confirmedAmountEur: args.confirmedAmountEur,
        comment: args.comment
      })
  },
  {
    name: "cancel_entry",
    description: "Cancel a provisional money entry with an explanatory reason.",
    requiredScope: "manage_entries",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Entry UUID or code" },
        reason: { type: "string", minLength: 1 }
      },
      required: ["id", "reason"]
    },
    execute: (auth, args) =>
      handleApiCancelEntry(auth, strArg(args, "id"), { reason: args.reason })
  }
];

export function listPermittedMcpTools(auth: ApiAuthContext) {
  return MCP_TOOLS.filter(
    tool =>
      auth.scopes.includes(tool.requiredScope) && canRoleUseScope(auth.user.role, tool.requiredScope)
  ).map(tool => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema
  }));
}

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: unknown;
}

function jsonRpcSuccess(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0" as const, id, result };
}

function jsonRpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0" as const, id, error: { code, message } };
}

function formatToolError(err: unknown): string {
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const p = first && first.path.length > 0 ? `${first.path.join(".")}: ` : "";
    return `${p}${first?.message ?? "Invalid tool arguments."}`;
  }
  return err instanceof Error ? err.message : "Tool execution failed.";
}

async function processSingleRpcMessage(
  msg: JsonRpcRequest,
  auth: ApiAuthContext
): Promise<{ isNotification: boolean; payload?: Record<string, unknown> }> {
  const hasId = msg.id !== undefined && msg.id !== null;
  const id = hasId ? (msg.id as string | number) : null;

  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return {
      isNotification: false,
      payload: jsonRpcError(id, -32600, "Invalid JSON-RPC 2.0 request.")
    };
  }

  const method = msg.method;
  const params =
    msg.params && typeof msg.params === "object" && !Array.isArray(msg.params)
      ? (msg.params as Record<string, unknown>)
      : {};

  // Notifications carry no response payload
  if (!hasId) {
    return { isNotification: true };
  }

  switch (method) {
    case "initialize": {
      const requestedVersion =
        typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = SUPPORTED_MCP_PROTOCOL_VERSIONS.includes(
        requestedVersion as (typeof SUPPORTED_MCP_PROTOCOL_VERSIONS)[number]
      )
        ? requestedVersion
        : SUPPORTED_MCP_PROTOCOL_VERSIONS[0];

      return {
        isNotification: false,
        payload: jsonRpcSuccess(id, {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false }
          },
          serverInfo: {
            name: "insa-racing-achats",
            version: "1.0.0"
          },
          instructions:
            "Manage INSA Rouen Racing purchase requests, buying options, approvals, money entries, department budgets, and audit logs. Use list_requests / list_entries / get_budget_summary first to inspect existing items before modifying."
        })
      };
    }

    case "ping": {
      return { isNotification: false, payload: jsonRpcSuccess(id, {}) };
    }

    case "tools/list": {
      return {
        isNotification: false,
        payload: jsonRpcSuccess(id, { tools: listPermittedMcpTools(auth) })
      };
    }

    case "tools/call": {
      const toolName = typeof params.name === "string" ? params.name : "";
      const toolArgs =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};

      const tool = MCP_TOOLS.find(t => t.name === toolName);
      if (!tool) {
        return {
          isNotification: false,
          payload: jsonRpcError(id, -32602, `Unknown MCP tool: "${toolName}"`)
        };
      }

      try {
        const result = await tool.execute(auth, toolArgs);
        return {
          isNotification: false,
          payload: jsonRpcSuccess(id, {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            isError: false
          })
        };
      } catch (err) {
        return {
          isNotification: false,
          payload: jsonRpcSuccess(id, {
            content: [{ type: "text", text: formatToolError(err) }],
            isError: true
          })
        };
      }
    }

    default: {
      return {
        isNotification: false,
        payload: jsonRpcError(id, -32601, `Method not found: ${method}`)
      };
    }
  }
}

export async function handleMcpPost(request: Request, auth: ApiAuthContext): Promise<Response> {
  const sessionId = request.headers.get("mcp-session-id") || randomUUID();
  const baseHeaders: Record<string, string> = {
    ...getApiCorsHeaders(),
    "Mcp-Session-Id": sessionId
  };

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(jsonRpcError(null, -32700, "Parse error: invalid JSON."), {
      status: 400,
      headers: baseHeaders
    });
  }

  if (Array.isArray(body)) {
    if (body.length === 0) {
      return Response.json(jsonRpcError(null, -32600, "Empty JSON-RPC batch."), {
        status: 400,
        headers: baseHeaders
      });
    }
    const responses: Record<string, unknown>[] = [];
    for (const item of body) {
      const res = await processSingleRpcMessage(
        item && typeof item === "object" ? (item as JsonRpcRequest) : {},
        auth
      );
      if (!res.isNotification && res.payload) {
        responses.push(res.payload);
      }
    }
    if (responses.length === 0) {
      return new Response(null, { status: 202, headers: baseHeaders });
    }
    return Response.json(responses, { status: 200, headers: baseHeaders });
  }

  if (!body || typeof body !== "object") {
    return Response.json(jsonRpcError(null, -32600, "Invalid JSON-RPC request."), {
      status: 400,
      headers: baseHeaders
    });
  }

  const outcome = await processSingleRpcMessage(body as JsonRpcRequest, auth);
  if (outcome.isNotification) {
    return new Response(null, { status: 202, headers: baseHeaders });
  }
  return Response.json(outcome.payload, { status: 200, headers: baseHeaders });
}
