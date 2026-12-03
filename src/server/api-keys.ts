import { randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { API_SCOPES, type ApiScope, type PublicUser, type UserRole } from "~/lib/constants";
import { recordAuditLog } from "./audit";
import { hashToken } from "./crypto";
import { getDb } from "./db";
import { ensureDbReady } from "./db/bootstrap";
import { apiKeys, users } from "./db/schema";
import { toPublicUser } from "./user-utils";

export interface ApiAuthContext {
  user: PublicUser;
  scopes: ApiScope[];
  keyId: string;
  keyName: string;
  keyPrefix: string;
}

export interface ApiKeySummary {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: ApiScope[];
  actorUserId: string;
  actorName: string;
  actorEmail: string;
  actorRole: UserRole;
  actorStatus: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

const VALID_SCOPE_SET = new Set<string>(API_SCOPES);

export function canRoleUseScope(role: UserRole, scope: ApiScope): boolean {
  switch (scope) {
    case "read":
      return role === "viewer" || role === "requestor" || role === "approver" || role === "master";
    case "write_requests":
      return role === "requestor" || role === "approver" || role === "master";
    case "approve":
      return role === "approver" || role === "master";
    case "manage_entries":
      return role === "approver" || role === "master";
    case "master":
      return role === "master";
  }
}

export function normalizeAndValidateScopes(
  rawScopes: readonly string[],
  actorRole: UserRole
): ApiScope[] {
  const unique = Array.from(
    new Set(rawScopes.map(s => s.trim()).filter((s): s is ApiScope => VALID_SCOPE_SET.has(s)))
  );
  if (unique.length === 0) {
    throw new Error("At least one valid API scope must be selected.");
  }
  for (const scope of unique) {
    if (!canRoleUseScope(actorRole, scope)) {
      throw new Error(
        `Scope "${scope}" requires higher privileges than linked user role "${actorRole}".`
      );
    }
  }
  return unique;
}

export function assertApiPermission(auth: ApiAuthContext, requiredScope: ApiScope): void {
  if (!auth.scopes.includes(requiredScope)) {
    throw new Error(`FORBIDDEN: API key lacks required "${requiredScope}" scope.`);
  }
  if (!canRoleUseScope(auth.user.role, requiredScope)) {
    throw new Error(
      `FORBIDDEN: Linked user role "${auth.user.role}" does not permit "${requiredScope}" actions.`
    );
  }
}

export function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  if (!authHeader) return null;
  const match = authHeader.match(/^\s*Bearer\s+(.+?)\s*$/i);
  if (!match || !match[1]) return null;
  return match[1];
}

export async function authenticateBearerToken(rawToken: string): Promise<ApiAuthContext> {
  const clean = rawToken.trim();
  if (!clean) {
    throw new Error("UNAUTHORIZED");
  }
  await ensureDbReady();
  const db = getDb();
  const digest = hashToken(clean);

  const [row] = await db
    .select({
      key: apiKeys,
      actor: users
    })
    .from(apiKeys)
    .innerJoin(users, eq(apiKeys.actorUserId, users.id))
    .where(eq(apiKeys.tokenHash, digest))
    .limit(1);

  if (!row) {
    throw new Error("UNAUTHORIZED");
  }
  if (row.key.revokedAt) {
    throw new Error("UNAUTHORIZED");
  }
  if (row.key.expiresAt && row.key.expiresAt.getTime() <= Date.now()) {
    throw new Error("UNAUTHORIZED");
  }
  if (row.actor.status !== "active") {
    throw new Error("UNAUTHORIZED");
  }

  const now = new Date();
  await db.update(apiKeys).set({ lastUsedAt: now }).where(eq(apiKeys.id, row.key.id));

  return {
    user: toPublicUser(row.actor),
    scopes: Array.isArray(row.key.scopes) ? row.key.scopes : [],
    keyId: row.key.id,
    keyName: row.key.name,
    keyPrefix: row.key.keyPrefix
  };
}

export async function authenticateBearerRequest(request: Request): Promise<ApiAuthContext> {
  const token = extractBearerToken(request);
  if (!token) {
    throw new Error("UNAUTHORIZED");
  }
  return authenticateBearerToken(token);
}

export async function createApiKeyByMaster(
  master: PublicUser,
  params: {
    name: string;
    actorUserId?: string;
    scopes: string[];
    expiresInDays?: number | null;
  }
): Promise<{ apiKey: ApiKeySummary; rawKey: string }> {
  if (master.role !== "master") {
    throw new Error("FORBIDDEN: Only the Master account can create API keys.");
  }
  await ensureDbReady();

  const cleanName = params.name.trim();
  if (cleanName.length < 2 || cleanName.length > 80) {
    throw new Error("API key name must be between 2 and 80 characters.");
  }

  const targetActorId = params.actorUserId?.trim() || master.id;
  const db = getDb();

  const [actorRow] = await db.select().from(users).where(eq(users.id, targetActorId)).limit(1);
  if (!actorRow) {
    throw new Error("Selected linked team member does not exist.");
  }
  if (actorRow.status !== "active") {
    throw new Error("API keys can only be linked to an active team member account.");
  }

  const scopes = normalizeAndValidateScopes(params.scopes, actorRow.role);

  let expiresAt: Date | null = null;
  if (params.expiresInDays !== undefined && params.expiresInDays !== null) {
    const days = Number(params.expiresInDays);
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      throw new Error("Expiration days must be between 1 and 3650 days (or blank for no expiry).");
    }
    expiresAt = new Date(Date.now() + Math.floor(days) * 86_400_000);
  }

  const rawKey = `insa_live_${randomBytes(32).toString("base64url")}`;
  const keyPrefix = rawKey.slice(0, 16);
  const tokenHash = hashToken(rawKey);

  const inserted = await db.transaction(async tx => {
    const [row] = await tx
      .insert(apiKeys)
      .values({
        name: cleanName,
        keyPrefix,
        tokenHash,
        actorUserId: actorRow.id,
        scopes,
        createdById: master.id,
        expiresAt
      })
      .returning();

    await recordAuditLog(tx, {
      actorId: master.id,
      actorLabel: `${master.fullName} (Master)`,
      action: "api_key_created",
      targetType: "api_key",
      targetId: row.id,
      targetCode: keyPrefix,
      summary: `Created API key "${cleanName}" (${keyPrefix}...) for ${actorRow.fullName} with scopes [${scopes.join(", ")}]`,
      details: {
        actorUserId: actorRow.id,
        actorEmail: actorRow.email,
        scopes,
        expiresAt: expiresAt ? expiresAt.toISOString() : null
      }
    });

    return row;
  });

  return {
    rawKey,
    apiKey: {
      id: inserted.id,
      name: inserted.name,
      keyPrefix: inserted.keyPrefix,
      scopes: inserted.scopes,
      actorUserId: actorRow.id,
      actorName: actorRow.fullName,
      actorEmail: actorRow.email,
      actorRole: actorRow.role,
      actorStatus: actorRow.status,
      expiresAt: inserted.expiresAt ? inserted.expiresAt.toISOString() : null,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: inserted.createdAt.toISOString()
    }
  };
}

export async function listApiKeysForAdmin(master: PublicUser): Promise<ApiKeySummary[]> {
  if (master.role !== "master") {
    throw new Error("FORBIDDEN: Only the Master account can view API keys.");
  }
  await ensureDbReady();
  const db = getDb();

  const rows = await db
    .select({
      key: apiKeys,
      actor: users
    })
    .from(apiKeys)
    .innerJoin(users, eq(apiKeys.actorUserId, users.id))
    .orderBy(desc(apiKeys.createdAt));

  return rows.map(({ key, actor }) => ({
    id: key.id,
    name: key.name,
    keyPrefix: key.keyPrefix,
    scopes: Array.isArray(key.scopes) ? key.scopes : [],
    actorUserId: actor.id,
    actorName: actor.fullName,
    actorEmail: actor.email,
    actorRole: actor.role,
    actorStatus: actor.status,
    expiresAt: key.expiresAt ? key.expiresAt.toISOString() : null,
    lastUsedAt: key.lastUsedAt ? key.lastUsedAt.toISOString() : null,
    revokedAt: key.revokedAt ? key.revokedAt.toISOString() : null,
    createdAt: key.createdAt.toISOString()
  }));
}

export async function revokeApiKeyByMaster(master: PublicUser, apiKeyId: string): Promise<void> {
  if (master.role !== "master") {
    throw new Error("FORBIDDEN: Only the Master account can revoke API keys.");
  }
  await ensureDbReady();
  const db = getDb();

  await db.transaction(async tx => {
    const [existing] = await tx
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, apiKeyId), isNull(apiKeys.revokedAt)))
      .limit(1);

    if (!existing) {
      throw new Error("Active API key not found (or already revoked).");
    }

    await tx
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(eq(apiKeys.id, existing.id));

    await recordAuditLog(tx, {
      actorId: master.id,
      actorLabel: `${master.fullName} (Master)`,
      action: "api_key_revoked",
      targetType: "api_key",
      targetId: existing.id,
      targetCode: existing.keyPrefix,
      summary: `Revoked API key "${existing.name}" (${existing.keyPrefix}...)`
    });
  });
}
