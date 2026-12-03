import type { APIEvent } from "@solidjs/start/server";
import { and, asc, eq } from "drizzle-orm";
import { ZodError, z } from "zod";
import {
  DEPARTMENTS,
  ENTRY_CATEGORIES,
  ENTRY_STATUSES,
  RATE_PERIODS,
  REQUEST_STATUSES,
  type DepartmentId,
  type EntryCategory,
  type RatePeriod
} from "~/lib/constants";
import { parseEurToCents } from "~/lib/format";
import { listAllSeasons, listAllUsersForAdmin } from "./admin";
import { authenticateBearerRequest, assertApiPermission, type ApiAuthContext } from "./api-keys";
import { listAuditLogs } from "./audit";
import {
  cancelProvisionalEntry,
  confirmProvisionalEntryWithInvoice,
  createMoneyEntry,
  editProvisionalEntry,
  getMoneyEntryItemLog,
  getSeasonBudgetSnapshot,
  masterDeleteMoneyEntry,
  masterUpdateMoneyEntry,
  upsertDepartmentBudgets
} from "./budget";
import { getDb } from "./db";
import { ensureDbReady } from "./db/bootstrap";
import { attachments, moneyEntries, purchaseRequests, seasons } from "./db/schema";
import { getEnv } from "./env";
import {
  addRequestComment,
  cancelActiveOrder,
  createPurchaseRequest,
  editUnreviewedPurchaseRequest,
  finalizeOrderWithInvoice,
  getActiveSeasonOrThrow,
  getPurchaseRequestDetail,
  listPurchaseRequests,
  markRequestBought,
  masterDeletePurchaseRequest,
  masterUpdatePurchaseRequest,
  performApproverReview,
  resolveStageTwoSelection,
  respondToCounterProposition,
  updateOrderSupplementalFees,
  withdrawUnreviewedRequest
} from "./requests";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const departmentIds = DEPARTMENTS.map(d => d.id) as [DepartmentId, ...DepartmentId[]];
const entryCategoryIds = ENTRY_CATEGORIES.map(c => c.id) as [EntryCategory, ...EntryCategory[]];

export const eurInputSchema = z
  .union([z.string(), z.number()])
  .transform(v => (typeof v === "number" ? String(v) : v.trim()));

export const nullableEurInputSchema = z
  .union([z.string(), z.number(), z.null()])
  .transform(v => {
    if (v === null) return null;
    const s = typeof v === "number" ? String(v) : v.trim();
    return s.length > 0 ? s : null;
  });

export const nullableUuidSchema = z.preprocess(
  v => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().uuid().nullable()
);

export const base64FileSchema = z.object({
  filename: z.string().trim().min(1, "Filename is required").max(180),
  contentBase64: z.string().min(1, "Base64 file content is required"),
  mimeType: z.string().trim().max(120).optional()
});

export type Base64FileInput = z.infer<typeof base64FileSchema>;

export const apiOptionInputSchema = z
  .object({
    id: z.string().uuid().optional().nullable(),
    clientKey: z.string().trim().min(1).optional(),
    label: z.string().trim().min(1, "Option title/supplier is required").max(160),
    productUrl: z
      .string()
      .trim()
      .max(500)
      .optional()
      .nullable()
      .refine(
        val => !val || /^https?:\/\//i.test(val),
        "Product URL must start with http:// or https://"
      ),
    unitPriceEur: eurInputSchema.optional(),
    priceEur: eurInputSchema.optional(),
    drawbacks: z.string().trim().max(1500).default("None specified"),
    notes: z.string().trim().max(1000).optional().nullable()
  })
  .refine(val => Boolean(val.unitPriceEur || val.priceEur), {
    message: "Option unitPriceEur is required"
  });

export const apiCreateRequestSchema = z.object({
  title: z.string().trim().min(3, "Title is required").max(140),
  quantity: z.coerce.number().int().min(1).max(100_000).default(1),
  department: z.enum(departmentIds),
  carSystem: z.string().trim().min(2, "Car system is required").max(120),
  explanation: z.string().trim().min(5, "Explanation is required").max(5000),
  options: z.array(apiOptionInputSchema).min(1).max(12),
  photos: z.array(base64FileSchema).max(10).optional().default([]),
  documents: z.array(base64FileSchema).max(10).optional().default([])
});

export const apiPatchRequestSchema = z.object({
  mode: z.enum(["auto", "unreviewed", "master"]).optional().default("auto"),
  requestCode: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  seasonId: z.string().uuid().optional(),
  department: z.enum(departmentIds).optional(),
  carSystem: z.string().trim().max(120).optional(),
  quantity: z.coerce.number().int().min(1).max(100_000).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  explanation: z.string().trim().max(10000).optional(),
  status: z.enum(REQUEST_STATUSES).optional(),
  creatorId: z.string().uuid().optional(),
  hasApproverResponse: z.boolean().optional(),
  selectedOptionId: nullableUuidSchema.optional(),
  selectedOptionClientKey: z.string().trim().optional().nullable(),
  selectedOptionPriceEur: nullableEurInputSchema.optional(),
  shippingEur: eurInputSchema.optional(),
  importFeeEur: eurInputSchema.optional(),
  finalAmountEur: nullableEurInputSchema.optional(),
  orderedById: nullableUuidSchema.optional(),
  orderedAt: z.string().trim().optional().nullable(),
  invoicedById: nullableUuidSchema.optional(),
  invoicedAt: z.string().trim().optional().nullable(),
  archivedAt: z.string().trim().optional().nullable(),
  createdAt: z.string().trim().optional(),
  options: z.array(apiOptionInputSchema).min(1).max(20).optional(),
  removeAttachmentIds: z.array(z.string().uuid()).optional().default([]),
  photos: z.array(base64FileSchema).max(10).optional().default([]),
  documents: z.array(base64FileSchema).max(10).optional().default([]),
  feeProofs: z.array(base64FileSchema).max(10).optional().default([]),
  invoices: z.array(base64FileSchema).max(10).optional().default([]),
  editReason: z.string().trim().max(1000).optional().default("")
});

export const apiDeleteRecordSchema = z.object({
  reason: z.string().trim().max(1000).optional().default("")
});

export const apiCommentSchema = z.object({
  comment: z.string().trim().min(1, "Comment is required").max(3000)
});

export const apiWithdrawSchema = z.object({
  reason: z.string().trim().max(1000).optional().default("")
});

export const apiReviewRequestSchema = z.object({
  decision: z.enum(["approve", "deny", "counter_propose"]),
  comment: z.string().trim().min(1, "Review comment is required").max(3000)
});

export const apiCounterResponseSchema = z.object({
  decision: z.enum(["accept", "counter_argue", "deny"]),
  comment: z.string().trim().max(3000).optional().default("")
});

export const apiSelectOptionSchema = z.object({
  decision: z.enum(["confirm_option", "deny"]),
  optionId: z.string().uuid().optional(),
  optionIndex: z.coerce.number().int().min(0).optional(),
  comment: z.string().trim().max(3000).optional().default("")
});

export const apiMarkBoughtSchema = z.object({
  shippingEur: eurInputSchema.optional(),
  importFeeEur: eurInputSchema.optional(),
  comment: z.string().trim().max(3000).optional().default(""),
  proofFiles: z.array(base64FileSchema).max(10).optional().default([])
});

export const apiUpdateFeesSchema = z.object({
  shippingEur: eurInputSchema,
  importFeeEur: eurInputSchema,
  comment: z.string().trim().max(3000).optional().default(""),
  proofFiles: z.array(base64FileSchema).max(10).optional().default([])
});

export const apiCancelOrderSchema = z.object({
  reason: z.string().trim().min(1, "Cancellation reason is required").max(1000)
});

export const apiFinalizeInvoiceSchema = z.object({
  invoiceFile: base64FileSchema,
  finalAmountEur: eurInputSchema.optional(),
  comment: z.string().trim().max(3000).optional().default("")
});

export const apiCreateEntrySchema = z.object({
  title: z.string().trim().min(2, "Title is required").max(140),
  category: z.enum(entryCategoryIds),
  amountEur: eurInputSchema,
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Valid date (YYYY-MM-DD) is required"),
  comment: z.string().trim().min(1, "Comment is required").max(3000),
  supportingFiles: z.array(base64FileSchema).max(10).optional().default([]),
  invoiceFile: base64FileSchema.optional().nullable()
});

export const apiPatchEntrySchema = z.object({
  mode: z.enum(["auto", "provisional", "master"]).optional().default("auto"),
  entryCode: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  seasonId: z.string().uuid().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  category: z.enum(entryCategoryIds).optional(),
  status: z.enum(ENTRY_STATUSES).optional(),
  amountEur: eurInputSchema.optional(),
  initialAmountEur: eurInputSchema.optional(),
  confirmedAmountEur: nullableEurInputSchema.optional(),
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  comment: z.string().trim().max(5000).optional(),
  createdById: z.string().uuid().optional(),
  confirmedById: nullableUuidSchema.optional(),
  confirmedAt: z.string().trim().optional().nullable(),
  createdAt: z.string().trim().optional(),
  removeAttachmentIds: z.array(z.string().uuid()).optional().default([]),
  supportingFiles: z.array(base64FileSchema).max(10).optional().default([]),
  invoiceFiles: z.array(base64FileSchema).max(10).optional().default([]),
  editReason: z.string().trim().max(1000).optional().default("")
});

export const apiConfirmEntrySchema = z.object({
  invoiceFile: base64FileSchema,
  confirmedAmountEur: eurInputSchema.optional(),
  comment: z.string().trim().max(3000).optional().default("")
});

export const apiCancelEntrySchema = z.object({
  reason: z.string().trim().min(1, "Cancellation reason is required").max(1000)
});

export const apiUpdateDepartmentBudgetsSchema = z.object({
  seasonId: z.string().trim().optional(),
  allocations: z
    .array(
      z.object({
        department: z.enum(departmentIds),
        allocatedEur: eurInputSchema.default("0")
      })
    )
    .min(1)
    .max(DEPARTMENTS.length)
});

export const apiListRequestsQuerySchema = z.object({
  seasonId: z.string().trim().optional(),
  department: z.union([z.literal("all"), z.enum(departmentIds)]).optional().default("all"),
  status: z
    .union([z.literal("all"), z.literal("archived"), z.enum(REQUEST_STATUSES)])
    .optional()
    .default("all"),
  search: z.string().trim().max(200).optional()
});

export const apiBudgetQuerySchema = z.object({
  seasonId: z.string().trim().optional(),
  periodUnit: z.enum(RATE_PERIODS).optional().default("month"),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  includeSpendings: z.boolean().optional().default(true),
  includeEntries: z.boolean().optional().default(true)
});

export const apiListEntriesQuerySchema = z.object({
  seasonId: z.string().trim().optional(),
  status: z.union([z.literal("all"), z.enum(ENTRY_STATUSES)]).optional().default("all"),
  category: z.union([z.literal("all"), z.enum(entryCategoryIds)]).optional().default("all"),
  search: z.string().trim().max(200).optional()
});

export const apiAuditLogsQuerySchema = z.object({
  seasonId: z.string().trim().optional(),
  action: z.string().trim().optional(),
  search: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(250).optional().default(100)
});

export function getApiCorsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id",
    "Access-Control-Expose-Headers": "Mcp-Session-Id"
  };
}

export function apiOptionsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: getApiCorsHeaders()
  });
}

export async function readJsonBody(request: Request, allowEmpty = false): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) {
    if (allowEmpty) return {};
    throw new Error("Request JSON body is required.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON request body.");
  }
}

export async function handleBearerRoute(
  event: APIEvent,
  fn: (auth: ApiAuthContext) => Promise<unknown>,
  status = 200
): Promise<Response> {
  try {
    const auth = await authenticateBearerRequest(event.request);
    const result = await fn(auth);
    return v1JsonResponse(result, status);
  } catch (err) {
    return v1ErrorResponse(err);
  }
}

export function v1JsonResponse(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: getApiCorsHeaders()
  });
}

export function v1ErrorResponse(err: unknown): Response {
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const pathPrefix = first && first.path.length > 0 ? `${first.path.join(".")}: ` : "";
    return v1JsonResponse(
      {
        error: `${pathPrefix}${first?.message ?? "Invalid request payload."}`,
        issues: err.issues
      },
      400
    );
  }

  const msg = err instanceof Error ? err.message : "Unexpected server error";
  let status = 400;
  let cleanMsg = msg;

  if (msg === "UNAUTHORIZED") {
    status = 401;
    cleanMsg = "Bearer API key authentication required.";
  } else if (msg.startsWith("FORBIDDEN")) {
    status = 403;
  } else if (msg.startsWith("RATE_LIMITED:")) {
    status = 429;
    cleanMsg = msg.slice("RATE_LIMITED:".length).trim();
  } else if (msg.startsWith("NOT_FOUND:")) {
    status = 404;
    cleanMsg = msg.slice("NOT_FOUND:".length).trim();
  } else if (/^.+ not found\.?$/i.test(msg)) {
    status = 404;
  }

  return v1JsonResponse({ error: cleanMsg }, status);
}

export function parseBase64Files(inputs: Base64FileInput[]): File[] {
  const { maxFileSizeBytes } = getEnv();
  return inputs.map(item => {
    const rawB64 = item.contentBase64.replace(/^data:[^;]+;base64,/i, "").trim();
    const buf = Buffer.from(rawB64, "base64");
    if (buf.length === 0) {
      throw new Error(`Decoded file "${item.filename}" is empty or invalid base64.`);
    }
    if (buf.length > maxFileSizeBytes) {
      throw new Error(`File "${item.filename}" exceeds the maximum allowed size.`);
    }
    const bytes = new Uint8Array(buf.byteLength);
    bytes.set(buf);
    return new File([bytes], item.filename, {
      type: item.mimeType || "application/octet-stream"
    });
  });
}

export async function resolveSeasonId(seasonIdOrCode?: string): Promise<string> {
  await ensureDbReady();
  const clean = seasonIdOrCode?.trim();
  if (!clean || clean.toLowerCase() === "active") {
    const active = await getActiveSeasonOrThrow();
    return active.id;
  }
  if (UUID_RE.test(clean)) {
    return clean;
  }
  const db = getDb();
  const [byCode] = await db
    .select({ id: seasons.id })
    .from(seasons)
    .where(eq(seasons.yearCode, clean.toUpperCase()))
    .limit(1);
  if (!byCode) {
    throw new Error(`NOT_FOUND: Season "${clean}" not found.`);
  }
  return byCode.id;
}

export async function resolveRequestId(idOrCode: string): Promise<string> {
  await ensureDbReady();
  const clean = idOrCode.trim();
  if (!clean) {
    throw new Error("NOT_FOUND: Purchase request identifier is required.");
  }
  const db = getDb();
  const whereClause = UUID_RE.test(clean)
    ? eq(purchaseRequests.id, clean)
    : eq(purchaseRequests.requestCode, clean.toUpperCase());
  const [row] = await db
    .select({ id: purchaseRequests.id })
    .from(purchaseRequests)
    .where(whereClause)
    .limit(1);
  if (!row) {
    throw new Error(`NOT_FOUND: Purchase request "${clean}" not found.`);
  }
  return row.id;
}

export async function resolveEntryId(idOrCode: string): Promise<string> {
  await ensureDbReady();
  const clean = idOrCode.trim();
  if (!clean) {
    throw new Error("NOT_FOUND: Money entry identifier is required.");
  }
  const db = getDb();
  const whereClause = UUID_RE.test(clean)
    ? eq(moneyEntries.id, clean)
    : eq(moneyEntries.entryCode, clean.toUpperCase());
  const [row] = await db
    .select({ id: moneyEntries.id })
    .from(moneyEntries)
    .where(whereClause)
    .limit(1);
  if (!row) {
    throw new Error(`NOT_FOUND: Money entry "${clean}" not found.`);
  }
  return row.id;
}

function centsToDecimalStr(cents: number): string {
  return (cents / 100).toFixed(2);
}

export async function handleApiGetIdentity(auth: ApiAuthContext) {
  assertApiPermission(auth, "read");
  let activeSeason: { id: string; name: string; yearCode: string; status: string } | null = null;
  try {
    const s = await getActiveSeasonOrThrow();
    activeSeason = { id: s.id, name: s.name, yearCode: s.yearCode, status: s.status };
  } catch {
    activeSeason = null;
  }
  return {
    key: {
      id: auth.keyId,
      name: auth.keyName,
      keyPrefix: auth.keyPrefix,
      scopes: auth.scopes
    },
    actor: auth.user,
    activeSeason
  };
}

export async function handleApiListSeasons(auth: ApiAuthContext) {
  assertApiPermission(auth, "read");
  return { seasons: await listAllSeasons() };
}

export async function handleApiListUsers(auth: ApiAuthContext) {
  assertApiPermission(auth, "read");
  const all = await listAllUsersForAdmin();
  const includeEmails = auth.user.role === "master" && auth.scopes.includes("master");
  return {
    users: all.map(u => ({
      id: u.id,
      fullName: u.fullName,
      title: u.title,
      role: u.role,
      status: u.status,
      ...(includeEmails ? { email: u.email } : {})
    }))
  };
}

export async function handleApiListAuditLogs(auth: ApiAuthContext, rawQuery: unknown) {
  assertApiPermission(auth, "read");
  const parsed = apiAuditLogsQuerySchema.parse(rawQuery ?? {});
  const seasonId =
    parsed.seasonId && parsed.seasonId !== "all"
      ? await resolveSeasonId(parsed.seasonId)
      : parsed.seasonId;
  const rows = await listAuditLogs({
    seasonId,
    action: parsed.action,
    search: parsed.search,
    limit: parsed.limit
  });
  return {
    logs: rows.map(r => ({
      ...r,
      createdAt: r.createdAt.toISOString()
    }))
  };
}

export async function handleApiListRequests(auth: ApiAuthContext, rawQuery: unknown) {
  assertApiPermission(auth, "read");
  const parsed = apiListRequestsQuerySchema.parse(rawQuery ?? {});
  const seasonId = await resolveSeasonId(parsed.seasonId);
  const items = await listPurchaseRequests({
    seasonId,
    department: parsed.department,
    status: parsed.status,
    search: parsed.search
  });
  return { seasonId, count: items.length, requests: items };
}

export async function handleApiGetRequest(auth: ApiAuthContext, idOrCode: string) {
  assertApiPermission(auth, "read");
  const detail = await getPurchaseRequestDetail(idOrCode);
  if (!detail) {
    throw new Error(`NOT_FOUND: Purchase request "${idOrCode}" not found.`);
  }
  return detail;
}

export async function handleApiCreateRequest(auth: ApiAuthContext, rawBody: unknown) {
  assertApiPermission(auth, "write_requests");
  const parsed = apiCreateRequestSchema.parse(rawBody);
  const created = await createPurchaseRequest(auth.user, {
    title: parsed.title,
    quantity: parsed.quantity,
    department: parsed.department,
    carSystem: parsed.carSystem,
    explanation: parsed.explanation,
    options: parsed.options.map(o => ({
      label: o.label,
      productUrl: o.productUrl,
      unitPriceEur: o.unitPriceEur,
      priceEur: o.priceEur,
      drawbacks: o.drawbacks,
      notes: o.notes
    })),
    photoFiles: parseBase64Files(parsed.photos),
    documentFiles: parseBase64Files(parsed.documents)
  });
  const detail = await getPurchaseRequestDetail(created.id);
  return { created, request: detail };
}

export async function handleApiPatchRequest(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  const parsed = apiPatchRequestSchema.parse(rawBody);
  const requestId = await resolveRequestId(idOrCode);
  const existing = await getPurchaseRequestDetail(requestId);
  if (!existing) {
    throw new Error("NOT_FOUND: Purchase request not found.");
  }

  const hasMasterOnlyFields =
    parsed.requestCode !== undefined ||
    parsed.seasonId !== undefined ||
    parsed.department !== undefined ||
    parsed.status !== undefined ||
    parsed.creatorId !== undefined ||
    parsed.hasApproverResponse !== undefined ||
    parsed.selectedOptionId !== undefined ||
    parsed.selectedOptionClientKey !== undefined ||
    parsed.selectedOptionPriceEur !== undefined ||
    parsed.shippingEur !== undefined ||
    parsed.importFeeEur !== undefined ||
    parsed.finalAmountEur !== undefined ||
    parsed.orderedById !== undefined ||
    parsed.orderedAt !== undefined ||
    parsed.invoicedById !== undefined ||
    parsed.invoicedAt !== undefined ||
    parsed.archivedAt !== undefined ||
    parsed.createdAt !== undefined ||
    parsed.feeProofs.length > 0 ||
    parsed.invoices.length > 0 ||
    parsed.editReason.length > 0;

  const canUnreviewedEdit =
    existing.status === "pending_review" &&
    !existing.hasApproverResponse &&
    (auth.user.id === existing.creator.id || auth.user.role === "master");

  const useMasterMode =
    parsed.mode === "master" ||
    (parsed.mode === "auto" && (hasMasterOnlyFields || !canUnreviewedEdit));

  if (!useMasterMode) {
    assertApiPermission(auth, "write_requests");
    if (!canUnreviewedEdit) {
      throw new Error(
        "FORBIDDEN: Request can only be edited normally before an approver has responded. Master privileges with 'master' scope are required for post-review edits."
      );
    }

    const nextQuantity = parsed.quantity ?? existing.quantity;
    const nextOptions = parsed.options
      ? parsed.options.map(o => ({
          label: o.label,
          productUrl: o.productUrl,
          unitPriceEur: o.unitPriceEur,
          priceEur: o.priceEur,
          drawbacks: o.drawbacks,
          notes: o.notes
        }))
      : existing.options.map(o => ({
          label: o.label,
          productUrl: o.productUrl,
          unitPriceEur: centsToDecimalStr(o.unitPriceCents),
          drawbacks: o.drawbacks,
          notes: o.notes
        }));

    await editUnreviewedPurchaseRequest(auth.user, {
      requestId: existing.id,
      title: parsed.title ?? existing.title,
      quantity: nextQuantity,
      carSystem: parsed.carSystem ?? existing.carSystem,
      explanation: parsed.explanation ?? existing.explanation,
      options: nextOptions,
      removeAttachmentIds: parsed.removeAttachmentIds,
      newPhotoFiles: parseBase64Files(parsed.photos),
      newDocumentFiles: parseBase64Files(parsed.documents)
    });

    const updated = await getPurchaseRequestDetail(existing.id);
    return { mode: "unreviewed" as const, request: updated };
  }

  assertApiPermission(auth, "master");
  const nextQuantity = parsed.quantity ?? existing.quantity;
  const masterOptions = parsed.options
    ? parsed.options.map((o, idx) => ({
        id: o.id ?? null,
        clientKey: o.clientKey || o.id || `opt-${idx}`,
        label: o.label,
        productUrl: o.productUrl ?? null,
        unitPriceEur: o.unitPriceEur,
        priceEur: o.priceEur,
        drawbacks: o.drawbacks,
        notes: o.notes ?? null
      }))
    : existing.options.map(o => ({
        id: o.id as string | null,
        clientKey: o.id,
        label: o.label,
        productUrl: o.productUrl,
        unitPriceEur: centsToDecimalStr(o.unitPriceCents) as string | undefined,
        priceEur: undefined as string | undefined,
        drawbacks: o.drawbacks,
        notes: o.notes
      }));

  let selectedOptionClientKey: string | null = existing.selectedOptionId;
  if (parsed.selectedOptionClientKey !== undefined) {
    selectedOptionClientKey = parsed.selectedOptionClientKey;
  } else if (parsed.selectedOptionId !== undefined) {
    const matched = masterOptions.find(o => o.id === parsed.selectedOptionId);
    selectedOptionClientKey = matched ? matched.clientKey : parsed.selectedOptionId;
  } else if (selectedOptionClientKey) {
    const matched = masterOptions.find(
      o => o.id === selectedOptionClientKey || o.clientKey === selectedOptionClientKey
    );
    selectedOptionClientKey = matched ? matched.clientKey : selectedOptionClientKey;
  }

  let selectedOptionPriceEur: string | null =
    existing.selectedOptionPriceCents !== null
      ? centsToDecimalStr(existing.selectedOptionPriceCents)
      : null;

  if (parsed.selectedOptionPriceEur !== undefined) {
    selectedOptionPriceEur = parsed.selectedOptionPriceEur;
  } else if (
    selectedOptionClientKey &&
    (parsed.options !== undefined ||
      parsed.quantity !== undefined ||
      parsed.selectedOptionId !== undefined ||
      parsed.selectedOptionClientKey !== undefined)
  ) {
    const matched = masterOptions.find(o => o.clientKey === selectedOptionClientKey);
    if (matched) {
      const unitCents = parseEurToCents(matched.unitPriceEur ?? matched.priceEur ?? "0", {
        allowZero: true
      });
      if (unitCents !== null) {
        selectedOptionPriceEur = centsToDecimalStr(unitCents * nextQuantity);
      }
    }
  }

  const removeSet = new Set(parsed.removeAttachmentIds);
  const attachmentUpdates = existing.attachments
    .filter(a => !removeSet.has(a.id))
    .map(a => ({
      id: a.id,
      originalName: a.originalName,
      kind: a.kind as "photo" | "document" | "invoice" | "fee_proof"
    }));

  const result = await masterUpdatePurchaseRequest(auth.user, {
    requestId: existing.id,
    requestCode: parsed.requestCode ?? existing.requestCode,
    seasonId: parsed.seasonId ?? existing.seasonId,
    department: parsed.department ?? existing.department,
    carSystem: parsed.carSystem ?? existing.carSystem,
    quantity: nextQuantity,
    title: parsed.title ?? existing.title,
    explanation: parsed.explanation ?? existing.explanation,
    status: parsed.status ?? existing.status,
    creatorId: parsed.creatorId ?? existing.creator.id,
    hasApproverResponse: parsed.hasApproverResponse ?? existing.hasApproverResponse,
    selectedOptionClientKey,
    selectedOptionPriceEur,
    shippingEur: parsed.shippingEur ?? centsToDecimalStr(existing.shippingCents),
    importFeeEur: parsed.importFeeEur ?? centsToDecimalStr(existing.importFeeCents),
    finalAmountEur:
      parsed.finalAmountEur !== undefined
        ? parsed.finalAmountEur
        : existing.finalAmountCents !== null
          ? centsToDecimalStr(existing.finalAmountCents)
          : null,
    orderedById: parsed.orderedById !== undefined ? parsed.orderedById : existing.orderedById,
    orderedAt: parsed.orderedAt !== undefined ? parsed.orderedAt : existing.orderedAt,
    invoicedById: parsed.invoicedById !== undefined ? parsed.invoicedById : existing.invoicedById,
    invoicedAt: parsed.invoicedAt !== undefined ? parsed.invoicedAt : existing.invoicedAt,
    archivedAt: parsed.archivedAt !== undefined ? parsed.archivedAt : existing.archivedAt,
    createdAt: parsed.createdAt ?? existing.createdAt,
    options: masterOptions,
    attachmentUpdates,
    removeAttachmentIds: parsed.removeAttachmentIds,
    newPhotoFiles: parseBase64Files(parsed.photos),
    newDocumentFiles: parseBase64Files(parsed.documents),
    newFeeProofFiles: parseBase64Files(parsed.feeProofs),
    newInvoiceFiles: parseBase64Files(parsed.invoices),
    editReason: parsed.editReason
  });

  const updated = await getPurchaseRequestDetail(existing.id);
  return { mode: "master" as const, ...result, request: updated };
}

export async function handleApiDeleteRequest(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "master");
  const parsed = apiDeleteRecordSchema.parse(rawBody ?? {});
  const requestId = await resolveRequestId(idOrCode);
  const deleted = await masterDeletePurchaseRequest(auth.user, requestId, parsed.reason);
  return { ok: true, deleted };
}

export async function handleApiCommentRequest(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "write_requests");
  const parsed = apiCommentSchema.parse(rawBody);
  const requestId = await resolveRequestId(idOrCode);
  await addRequestComment(auth.user, requestId, parsed.comment);
  return { ok: true, request: await getPurchaseRequestDetail(requestId) };
}

export async function handleApiWithdrawRequest(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "write_requests");
  const parsed = apiWithdrawSchema.parse(rawBody ?? {});
  const requestId = await resolveRequestId(idOrCode);
  await withdrawUnreviewedRequest(auth.user, requestId, parsed.reason);
  return { ok: true, request: await getPurchaseRequestDetail(requestId) };
}

export async function handleApiReviewRequest(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "approve");
  const parsed = apiReviewRequestSchema.parse(rawBody);
  const requestId = await resolveRequestId(idOrCode);
  await performApproverReview(auth.user, {
    requestId,
    decision: parsed.decision,
    comment: parsed.comment
  });
  return { ok: true, request: await getPurchaseRequestDetail(requestId) };
}

export async function handleApiRespondCounter(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "write_requests");
  const parsed = apiCounterResponseSchema.parse(rawBody);
  const requestId = await resolveRequestId(idOrCode);
  await respondToCounterProposition(auth.user, {
    requestId,
    decision: parsed.decision,
    comment: parsed.comment
  });
  return { ok: true, request: await getPurchaseRequestDetail(requestId) };
}

export async function handleApiSelectOption(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "approve");
  const parsed = apiSelectOptionSchema.parse(rawBody);
  const requestId = await resolveRequestId(idOrCode);

  let optionId = parsed.optionId;
  if (parsed.decision === "confirm_option" && !optionId && parsed.optionIndex !== undefined) {
    const detail = await getPurchaseRequestDetail(requestId);
    const matched = detail?.options[parsed.optionIndex];
    if (!matched) {
      throw new Error(`Option index ${parsed.optionIndex} out of range for request.`);
    }
    optionId = matched.id;
  }

  await resolveStageTwoSelection(auth.user, {
    requestId,
    decision: parsed.decision,
    optionId,
    comment: parsed.comment
  });
  return { ok: true, request: await getPurchaseRequestDetail(requestId) };
}

export async function handleApiMarkRequestBought(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "approve");
  const parsed = apiMarkBoughtSchema.parse(rawBody ?? {});
  const requestId = await resolveRequestId(idOrCode);
  await markRequestBought(auth.user, {
    requestId,
    shippingEur: parsed.shippingEur,
    importFeeEur: parsed.importFeeEur,
    comment: parsed.comment,
    proofFiles: parseBase64Files(parsed.proofFiles)
  });
  return { ok: true, request: await getPurchaseRequestDetail(requestId) };
}

export async function handleApiUpdateOrderFees(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "approve");
  const parsed = apiUpdateFeesSchema.parse(rawBody);
  const requestId = await resolveRequestId(idOrCode);
  await updateOrderSupplementalFees(auth.user, {
    requestId,
    shippingEur: parsed.shippingEur,
    importFeeEur: parsed.importFeeEur,
    comment: parsed.comment,
    proofFiles: parseBase64Files(parsed.proofFiles)
  });
  return { ok: true, request: await getPurchaseRequestDetail(requestId) };
}

export async function handleApiCancelOrder(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "approve");
  const parsed = apiCancelOrderSchema.parse(rawBody);
  const requestId = await resolveRequestId(idOrCode);
  await cancelActiveOrder(auth.user, requestId, parsed.reason);
  return { ok: true, request: await getPurchaseRequestDetail(requestId) };
}

export async function handleApiFinalizeInvoice(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "approve");
  const parsed = apiFinalizeInvoiceSchema.parse(rawBody);
  const requestId = await resolveRequestId(idOrCode);
  const [invoiceFile] = parseBase64Files([parsed.invoiceFile]);
  await finalizeOrderWithInvoice(auth.user, {
    requestId,
    invoiceFile,
    finalAmountEur: parsed.finalAmountEur,
    comment: parsed.comment
  });
  return { ok: true, request: await getPurchaseRequestDetail(requestId) };
}

export async function handleApiGetBudget(auth: ApiAuthContext, rawQuery: unknown) {
  assertApiPermission(auth, "read");
  const parsed = apiBudgetQuerySchema.parse(rawQuery ?? {});
  const seasonId = await resolveSeasonId(parsed.seasonId);
  const snapshot = await getSeasonBudgetSnapshot({
    seasonId,
    periodUnit: parsed.periodUnit as RatePeriod,
    fromDate: parsed.fromDate,
    toDate: parsed.toDate
  });
  return {
    season: snapshot.season,
    departmentAllocations: snapshot.departmentAllocations,
    analytics: snapshot.analytics,
    spendings: parsed.includeSpendings ? snapshot.spendings : undefined,
    provisionalSpendings: parsed.includeSpendings ? snapshot.provisionalSpendings : undefined,
    entries: parsed.includeEntries ? snapshot.entries : undefined
  };
}

export async function handleApiUpdateDepartmentBudgets(auth: ApiAuthContext, rawBody: unknown) {
  assertApiPermission(auth, "manage_entries");
  const parsed = apiUpdateDepartmentBudgetsSchema.parse(rawBody);
  const seasonId = await resolveSeasonId(parsed.seasonId);
  await upsertDepartmentBudgets(auth.user, {
    seasonId,
    allocations: parsed.allocations
  });
  return { ok: true, seasonId };
}

export async function handleApiListEntries(auth: ApiAuthContext, rawQuery: unknown) {
  assertApiPermission(auth, "read");
  const parsed = apiListEntriesQuerySchema.parse(rawQuery ?? {});
  const seasonId = await resolveSeasonId(parsed.seasonId);
  const snapshot = await getSeasonBudgetSnapshot({
    seasonId,
    periodUnit: "month"
  });
  let entries = snapshot.entries;
  if (parsed.status !== "all") {
    entries = entries.filter(e => e.status === parsed.status);
  }
  if (parsed.category !== "all") {
    entries = entries.filter(e => e.category === parsed.category);
  }
  if (parsed.search) {
    const needle = parsed.search.toLowerCase();
    entries = entries.filter(
      e =>
        e.entryCode.toLowerCase().includes(needle) ||
        e.title.toLowerCase().includes(needle) ||
        e.comment.toLowerCase().includes(needle)
    );
  }
  return { seasonId, count: entries.length, entries };
}

async function getRawEntryDetail(entryId: string) {
  await ensureDbReady();
  const db = getDb();
  const [entry] = await db.select().from(moneyEntries).where(eq(moneyEntries.id, entryId)).limit(1);
  if (!entry) {
    throw new Error("NOT_FOUND: Money entry not found.");
  }
  const atts = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.entityType, "entry"), eq(attachments.entityId, entry.id)))
    .orderBy(asc(attachments.createdAt));

  const log = await getMoneyEntryItemLog(entry.id);
  return {
    id: entry.id,
    entryCode: entry.entryCode,
    seasonId: entry.seasonId,
    title: entry.title,
    category: entry.category,
    status: entry.status,
    initialAmountCents: entry.initialAmountCents,
    confirmedAmountCents: entry.confirmedAmountCents,
    effectiveAmountCents:
      entry.status === "confirmed" && entry.confirmedAmountCents !== null
        ? entry.confirmedAmountCents
        : entry.initialAmountCents,
    entryDate: entry.entryDate,
    comment: entry.comment,
    createdById: entry.createdById,
    confirmedById: entry.confirmedById ?? null,
    confirmedAt: entry.confirmedAt ? entry.confirmedAt.toISOString() : null,
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
    attachments: atts.map(a => ({
      id: a.id,
      kind: a.kind,
      originalName: a.originalName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      createdAt: a.createdAt.toISOString()
    })),
    timeline: log?.events ?? []
  };
}

export async function handleApiGetEntry(auth: ApiAuthContext, idOrCode: string) {
  assertApiPermission(auth, "read");
  const entryId = await resolveEntryId(idOrCode);
  return getRawEntryDetail(entryId);
}

export async function handleApiCreateEntry(auth: ApiAuthContext, rawBody: unknown) {
  assertApiPermission(auth, "manage_entries");
  const parsed = apiCreateEntrySchema.parse(rawBody);
  const supportingFiles = parseBase64Files(parsed.supportingFiles);
  const invoiceFile = parsed.invoiceFile ? parseBase64Files([parsed.invoiceFile])[0] : null;
  const created = await createMoneyEntry(auth.user, {
    title: parsed.title,
    category: parsed.category,
    amountEur: parsed.amountEur,
    entryDate: parsed.entryDate,
    comment: parsed.comment,
    supportingFiles,
    invoiceFile
  });
  return { created, entry: await getRawEntryDetail(created.id) };
}

export async function handleApiPatchEntry(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  const parsed = apiPatchEntrySchema.parse(rawBody);
  const entryId = await resolveEntryId(idOrCode);
  const existing = await getRawEntryDetail(entryId);

  const hasMasterOnlyFields =
    parsed.entryCode !== undefined ||
    parsed.seasonId !== undefined ||
    parsed.status !== undefined ||
    parsed.initialAmountEur !== undefined ||
    parsed.confirmedAmountEur !== undefined ||
    parsed.createdById !== undefined ||
    parsed.confirmedById !== undefined ||
    parsed.confirmedAt !== undefined ||
    parsed.createdAt !== undefined ||
    parsed.invoiceFiles.length > 0 ||
    parsed.editReason.length > 0;

  const canProvisionalEdit = existing.status === "provisional";
  const useMasterMode =
    parsed.mode === "master" ||
    (parsed.mode === "auto" && (hasMasterOnlyFields || !canProvisionalEdit));

  if (!useMasterMode) {
    assertApiPermission(auth, "manage_entries");
    if (!canProvisionalEdit) {
      throw new Error(
        "FORBIDDEN: Only provisional entries can be edited normally. Master privileges with 'master' scope are required to edit confirmed or cancelled entries."
      );
    }

    await editProvisionalEntry(auth.user, {
      entryId: existing.id,
      title: parsed.title ?? existing.title,
      category: parsed.category ?? existing.category,
      amountEur: parsed.amountEur ?? centsToDecimalStr(existing.initialAmountCents),
      entryDate: parsed.entryDate ?? existing.entryDate,
      comment: parsed.comment ?? existing.comment,
      removeAttachmentIds: parsed.removeAttachmentIds,
      newSupportingFiles: parseBase64Files(parsed.supportingFiles)
    });

    return { mode: "provisional" as const, entry: await getRawEntryDetail(existing.id) };
  }

  assertApiPermission(auth, "master");
  const removeSet = new Set(parsed.removeAttachmentIds);
  const attachmentUpdates = existing.attachments
    .filter(a => !removeSet.has(a.id))
    .map(a => ({
      id: a.id,
      originalName: a.originalName,
      kind: a.kind as "supporting_doc" | "invoice"
    }));

  const nextInitialEur =
    parsed.initialAmountEur ??
    parsed.amountEur ??
    centsToDecimalStr(existing.initialAmountCents);

  const result = await masterUpdateMoneyEntry(auth.user, {
    entryId: existing.id,
    entryCode: parsed.entryCode ?? existing.entryCode,
    seasonId: parsed.seasonId ?? existing.seasonId,
    title: parsed.title ?? existing.title,
    category: parsed.category ?? existing.category,
    status: parsed.status ?? existing.status,
    initialAmountEur: nextInitialEur,
    confirmedAmountEur:
      parsed.confirmedAmountEur !== undefined
        ? parsed.confirmedAmountEur
        : existing.confirmedAmountCents !== null
          ? centsToDecimalStr(existing.confirmedAmountCents)
          : null,
    entryDate: parsed.entryDate ?? existing.entryDate,
    comment: parsed.comment ?? existing.comment,
    createdById: parsed.createdById ?? existing.createdById,
    confirmedById: parsed.confirmedById !== undefined ? parsed.confirmedById : existing.confirmedById,
    confirmedAt: parsed.confirmedAt !== undefined ? parsed.confirmedAt : existing.confirmedAt,
    createdAt: parsed.createdAt ?? existing.createdAt,
    attachmentUpdates,
    removeAttachmentIds: parsed.removeAttachmentIds,
    newSupportingFiles: parseBase64Files(parsed.supportingFiles),
    newInvoiceFiles: parseBase64Files(parsed.invoiceFiles),
    editReason: parsed.editReason
  });

  return { mode: "master" as const, ...result, entry: await getRawEntryDetail(existing.id) };
}

export async function handleApiConfirmEntry(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "manage_entries");
  const parsed = apiConfirmEntrySchema.parse(rawBody);
  const entryId = await resolveEntryId(idOrCode);
  const [invoiceFile] = parseBase64Files([parsed.invoiceFile]);
  await confirmProvisionalEntryWithInvoice(auth.user, {
    entryId,
    invoiceFile,
    confirmedAmountEur: parsed.confirmedAmountEur,
    comment: parsed.comment
  });
  return { ok: true, entry: await getRawEntryDetail(entryId) };
}

export async function handleApiCancelEntry(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "manage_entries");
  const parsed = apiCancelEntrySchema.parse(rawBody);
  const entryId = await resolveEntryId(idOrCode);
  await cancelProvisionalEntry(auth.user, entryId, parsed.reason);
  return { ok: true, entry: await getRawEntryDetail(entryId) };
}

export async function handleApiDeleteEntry(
  auth: ApiAuthContext,
  idOrCode: string,
  rawBody: unknown
) {
  assertApiPermission(auth, "master");
  const parsed = apiDeleteRecordSchema.parse(rawBody ?? {});
  const entryId = await resolveEntryId(idOrCode);
  const deleted = await masterDeleteMoneyEntry(auth.user, entryId, parsed.reason);
  return { ok: true, deleted };
}
