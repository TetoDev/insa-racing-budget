import { DEPARTMENTS, ENTRY_CATEGORIES, ENTRY_STATUSES, RATE_PERIODS, REQUEST_STATUSES } from "~/lib/constants";
import { getEnv } from "./env";

export function buildOpenApiSpec(serverOrigin?: string) {
  let baseUrl = serverOrigin?.replace(/\/$/, "");
  if (!baseUrl) {
    try {
      baseUrl = getEnv().appUrl;
    } catch {
      baseUrl = "https://app.insa-racing.fr";
    }
  }

  const departmentIds = DEPARTMENTS.map(d => d.id);
  const categoryIds = ENTRY_CATEGORIES.map(c => c.id);
  const idParam = {
    name: "id",
    in: "path",
    required: true,
    description: "Record UUID OR human-readable code (e.g. 26-AERO-001 or 26-ENT-001).",
    schema: { type: "string" }
  };

  return {
    openapi: "3.1.0",
    info: {
      title: "INSA Racing Achats & Budget API (Mistral Integration)",
      version: "1.0.0",
      description:
        "Authenticated JSON REST API for managing Formula Student purchase requests, items/buying options, approvals, supplier orders, money entries, department budgets, and audit logs. Supports Bearer API keys created in Master Admin. A remote Streamable HTTP MCP server is also available at /api/mcp with the same Bearer token."
    },
    servers: [{ url: baseUrl }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "API Key (insa_live_...)"
        }
      },
      schemas: {
        Base64File: {
          type: "object",
          required: ["filename", "contentBase64"],
          properties: {
            filename: { type: "string", example: "invoice.pdf" },
            contentBase64: { type: "string", description: "Base64-encoded file bytes." },
            mimeType: { type: "string", example: "application/pdf" }
          }
        },
        BuyingOptionInput: {
          type: "object",
          required: ["label", "unitPriceEur"],
          properties: {
            id: { type: "string", format: "uuid", nullable: true },
            clientKey: { type: "string" },
            label: { type: "string", example: "Easy Composites" },
            productUrl: { type: "string", format: "uri", nullable: true },
            unitPriceEur: {
              oneOf: [{ type: "string" }, { type: "number" }],
              example: "49.50"
            },
            drawbacks: { type: "string", example: "7 days shipping lead time" },
            notes: { type: "string", nullable: true }
          }
        },
        ErrorResponse: {
          type: "object",
          properties: {
            error: { type: "string" },
            issues: { type: "array", items: { type: "object" } }
          }
        }
      }
    },
    paths: {
      "/api/v1/me": {
        get: {
          operationId: "getApiIdentity",
          summary: "Inspect current API key scopes, linked actor user, and active season",
          responses: { "200": { description: "Identity & active season" } }
        }
      },
      "/api/v1/seasons": {
        get: {
          operationId: "listSeasons",
          summary: "List all budget seasons",
          responses: { "200": { description: "Seasons list" } }
        }
      },
      "/api/v1/users": {
        get: {
          operationId: "listTeamMembers",
          summary: "List team members (for resolving creatorId / orderedById / invoicedById)",
          responses: { "200": { description: "Team members list" } }
        }
      },
      "/api/v1/audit-logs": {
        get: {
          operationId: "listAuditLogs",
          summary: "Query global immutable audit logs",
          parameters: [
            { name: "seasonId", in: "query", schema: { type: "string" } },
            { name: "action", in: "query", schema: { type: "string" } },
            { name: "search", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 250 } }
          ],
          responses: { "200": { description: "Audit log rows" } }
        }
      },
      "/api/v1/budget": {
        get: {
          operationId: "getBudgetSummary",
          summary: "Get full season budget snapshot, analytics KPIs, department breakdown, spendings, and entries",
          parameters: [
            {
              name: "seasonId",
              in: "query",
              description: "Season UUID, year code (e.g. 26), or 'active' (default).",
              schema: { type: "string" }
            },
            { name: "periodUnit", in: "query", schema: { type: "string", enum: [...RATE_PERIODS] } },
            { name: "fromDate", in: "query", schema: { type: "string", format: "date" } },
            { name: "toDate", in: "query", schema: { type: "string", format: "date" } },
            { name: "includeSpendings", in: "query", schema: { type: "boolean", default: true } },
            { name: "includeEntries", in: "query", schema: { type: "boolean", default: true } }
          ],
          responses: { "200": { description: "Season budget snapshot" } }
        }
      },
      "/api/v1/budget/allocations": {
        post: {
          operationId: "updateDepartmentBudgets",
          summary: "Update department budget envelopes (requires manage_entries scope + approver/master)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["allocations"],
                  properties: {
                    seasonId: { type: "string", description: "Season UUID, year code, or active." },
                    allocations: {
                      type: "array",
                      items: {
                        type: "object",
                        required: ["department", "allocatedEur"],
                        properties: {
                          department: { type: "string", enum: departmentIds },
                          allocatedEur: { oneOf: [{ type: "string" }, { type: "number" }] }
                        }
                      }
                    }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Allocations updated" } }
        }
      },
      "/api/v1/requests": {
        get: {
          operationId: "listRequests",
          summary: "List or search purchase requests & items",
          parameters: [
            { name: "seasonId", in: "query", schema: { type: "string" } },
            { name: "department", in: "query", schema: { type: "string", enum: ["all", ...departmentIds] } },
            {
              name: "status",
              in: "query",
              schema: { type: "string", enum: ["all", "archived", ...REQUEST_STATUSES] }
            },
            { name: "search", in: "query", schema: { type: "string" } }
          ],
          responses: { "200": { description: "Matching purchase requests" } }
        },
        post: {
          operationId: "createRequest",
          summary: "Create a new purchase request / item with 1..12 buying options",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["title", "department", "carSystem", "explanation", "options"],
                  properties: {
                    title: { type: "string", minLength: 3, maxLength: 140 },
                    quantity: { type: "integer", minimum: 1, maximum: 100000, default: 1 },
                    department: { type: "string", enum: departmentIds },
                    carSystem: { type: "string", minLength: 2, maxLength: 120 },
                    explanation: { type: "string", minLength: 5, maxLength: 5000 },
                    options: {
                      type: "array",
                      minItems: 1,
                      items: { $ref: "#/components/schemas/BuyingOptionInput" }
                    },
                    photos: { type: "array", items: { $ref: "#/components/schemas/Base64File" } },
                    documents: { type: "array", items: { $ref: "#/components/schemas/Base64File" } }
                  }
                }
              }
            }
          },
          responses: { "201": { description: "Purchase request created" } }
        }
      },
      "/api/v1/requests/{id}": {
        parameters: [idParam],
        get: {
          operationId: "getRequest",
          summary: "Get full details, buying options, attachments, and timeline for one request/item",
          responses: { "200": { description: "Request detail" }, "404": { description: "Not found" } }
        },
        patch: {
          operationId: "updateRequest",
          summary:
            "Modify an unreviewed request (write_requests) or partially/fully modify any field/status/option via Master override (master scope)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    mode: { type: "string", enum: ["auto", "unreviewed", "master"], default: "auto" },
                    title: { type: "string" },
                    quantity: { type: "integer", minimum: 1 },
                    department: { type: "string", enum: departmentIds },
                    carSystem: { type: "string" },
                    explanation: { type: "string" },
                    status: { type: "string", enum: [...REQUEST_STATUSES] },
                    selectedOptionId: { type: "string", format: "uuid", nullable: true },
                    selectedOptionPriceEur: {
                      oneOf: [{ type: "string" }, { type: "number" }, { type: "null" }]
                    },
                    shippingEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    importFeeEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    finalAmountEur: {
                      oneOf: [{ type: "string" }, { type: "number" }, { type: "null" }]
                    },
                    options: {
                      type: "array",
                      items: { $ref: "#/components/schemas/BuyingOptionInput" }
                    },
                    editReason: { type: "string" }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Request updated" } }
        },
        delete: {
          operationId: "deleteRequest",
          summary: "Permanently delete a purchase request/item (Master scope required)",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { reason: { type: "string" } }
                }
              }
            }
          },
          responses: { "200": { description: "Request permanently deleted" } }
        }
      },
      "/api/v1/requests/{id}/comment": {
        parameters: [idParam],
        post: {
          operationId: "commentRequest",
          summary: "Add a discussion comment to a purchase request",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["comment"],
                  properties: { comment: { type: "string", minLength: 1 } }
                }
              }
            }
          },
          responses: { "200": { description: "Comment recorded" } }
        }
      },
      "/api/v1/requests/{id}/withdraw": {
        parameters: [idParam],
        post: {
          operationId: "withdrawRequest",
          summary: "Withdraw an unreviewed request before approver review",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: { type: "object", properties: { reason: { type: "string" } } }
              }
            }
          },
          responses: { "200": { description: "Request withdrawn" } }
        }
      },
      "/api/v1/requests/{id}/review": {
        parameters: [idParam],
        post: {
          operationId: "reviewRequest",
          summary: "Approve, deny, or counter-propose a pending purchase request (approve scope)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["decision", "comment"],
                  properties: {
                    decision: { type: "string", enum: ["approve", "deny", "counter_propose"] },
                    comment: { type: "string", minLength: 1 }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Review decision recorded" } }
        }
      },
      "/api/v1/requests/{id}/counter-response": {
        parameters: [idParam],
        post: {
          operationId: "respondCounterProposition",
          summary: "Accept, counter-argue, or decline an approver's counter-proposition",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["decision"],
                  properties: {
                    decision: { type: "string", enum: ["accept", "counter_argue", "deny"] },
                    comment: { type: "string" }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Counter-proposition response recorded" } }
        }
      },
      "/api/v1/requests/{id}/select-option": {
        parameters: [idParam],
        post: {
          operationId: "selectOption",
          summary: "Select buying option (moves to approved_to_buy) or deny during stage 2 (approve scope)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["decision"],
                  properties: {
                    decision: { type: "string", enum: ["confirm_option", "deny"] },
                    optionId: { type: "string", format: "uuid" },
                    optionIndex: { type: "integer", minimum: 0 },
                    comment: { type: "string" }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Stage 2 decision applied" } }
        }
      },
      "/api/v1/requests/{id}/mark-bought": {
        parameters: [idParam],
        post: {
          operationId: "markRequestBought",
          summary: "Mark an approved_to_buy request as bought/ordered (moves to order status)",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    shippingEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    importFeeEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    comment: { type: "string" },
                    proofFiles: { type: "array", items: { $ref: "#/components/schemas/Base64File" } }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Order marked as bought" } }
        }
      },
      "/api/v1/requests/{id}/fees": {
        parameters: [idParam],
        post: {
          operationId: "updateOrderFees",
          summary: "Update shipping and import/customs fees on an approved/ordered request",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["shippingEur", "importFeeEur"],
                  properties: {
                    shippingEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    importFeeEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    comment: { type: "string" },
                    proofFiles: { type: "array", items: { $ref: "#/components/schemas/Base64File" } }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Supplemental fees updated" } }
        }
      },
      "/api/v1/requests/{id}/cancel-order": {
        parameters: [idParam],
        post: {
          operationId: "cancelOrder",
          summary: "Cancel an approved/ordered request and archive it",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["reason"],
                  properties: { reason: { type: "string", minLength: 1 } }
                }
              }
            }
          },
          responses: { "200": { description: "Order cancelled" } }
        }
      },
      "/api/v1/requests/{id}/invoice": {
        parameters: [idParam],
        post: {
          operationId: "finalizeRequestInvoice",
          summary: "Upload invoice (base64) to finalize an order as final spending",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["invoiceFile"],
                  properties: {
                    invoiceFile: { $ref: "#/components/schemas/Base64File" },
                    finalAmountEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    comment: { type: "string" }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Order finalized with invoice" } }
        }
      },
      "/api/v1/entries": {
        get: {
          operationId: "listEntries",
          summary: "List money/funding entries for a season",
          parameters: [
            { name: "seasonId", in: "query", schema: { type: "string" } },
            { name: "status", in: "query", schema: { type: "string", enum: ["all", ...ENTRY_STATUSES] } },
            { name: "category", in: "query", schema: { type: "string", enum: ["all", ...categoryIds] } },
            { name: "search", in: "query", schema: { type: "string" } }
          ],
          responses: { "200": { description: "Money entries list" } }
        },
        post: {
          operationId: "createEntry",
          summary: "Create a provisional (or immediately confirmed with invoiceFile) money entry",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["title", "category", "amountEur", "entryDate", "comment"],
                  properties: {
                    title: { type: "string", minLength: 2, maxLength: 140 },
                    category: { type: "string", enum: categoryIds },
                    amountEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    entryDate: { type: "string", format: "date", example: "2026-12-03" },
                    comment: { type: "string", minLength: 1 },
                    supportingFiles: { type: "array", items: { $ref: "#/components/schemas/Base64File" } },
                    invoiceFile: { $ref: "#/components/schemas/Base64File" }
                  }
                }
              }
            }
          },
          responses: { "201": { description: "Money entry created" } }
        }
      },
      "/api/v1/entries/{id}": {
        parameters: [idParam],
        get: {
          operationId: "getEntry",
          summary: "Get details, attachments, and item log of one money entry",
          responses: { "200": { description: "Money entry detail" }, "404": { description: "Not found" } }
        },
        patch: {
          operationId: "updateEntry",
          summary: "Modify a provisional entry (manage_entries) or any entry via Master override (master)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    mode: { type: "string", enum: ["auto", "provisional", "master"], default: "auto" },
                    title: { type: "string" },
                    category: { type: "string", enum: categoryIds },
                    status: { type: "string", enum: [...ENTRY_STATUSES] },
                    amountEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    confirmedAmountEur: {
                      oneOf: [{ type: "string" }, { type: "number" }, { type: "null" }]
                    },
                    entryDate: { type: "string", format: "date" },
                    comment: { type: "string" },
                    editReason: { type: "string" }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Money entry updated" } }
        },
        delete: {
          operationId: "deleteEntry",
          summary: "Permanently delete a money entry (Master scope required)",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: { type: "object", properties: { reason: { type: "string" } } }
              }
            }
          },
          responses: { "200": { description: "Money entry deleted" } }
        }
      },
      "/api/v1/entries/{id}/confirm": {
        parameters: [idParam],
        post: {
          operationId: "confirmEntry",
          summary: "Confirm a provisional money entry with an invoice file",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["invoiceFile"],
                  properties: {
                    invoiceFile: { $ref: "#/components/schemas/Base64File" },
                    confirmedAmountEur: { oneOf: [{ type: "string" }, { type: "number" }] },
                    comment: { type: "string" }
                  }
                }
              }
            }
          },
          responses: { "200": { description: "Money entry confirmed" } }
        }
      },
      "/api/v1/entries/{id}/cancel": {
        parameters: [idParam],
        post: {
          operationId: "cancelEntry",
          summary: "Cancel a provisional money entry",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["reason"],
                  properties: { reason: { type: "string", minLength: 1 } }
                }
              }
            }
          },
          responses: { "200": { description: "Money entry cancelled" } }
        }
      }
    }
  };
}
