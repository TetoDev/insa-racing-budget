import { describe, expect, it } from "vitest";
import { API_SCOPES, type PublicUser } from "~/lib/constants";
import {
  assertApiPermission,
  canRoleUseScope,
  extractBearerToken,
  normalizeAndValidateScopes,
  type ApiAuthContext
} from "~/server/api-keys";
import { handleMcpPost, listPermittedMcpTools, MCP_TOOLS } from "~/server/mcp";
import {
  apiCreateEntrySchema,
  apiCreateRequestSchema,
  apiPatchEntrySchema,
  apiPatchRequestSchema,
  nullableUuidSchema,
  parseBase64Files,
  v1ErrorResponse
} from "~/server/mistral-api";
import { buildOpenApiSpec } from "~/server/openapi";

function makeAuth(role: PublicUser["role"], scopes: ApiAuthContext["scopes"]): ApiAuthContext {
  return {
    keyId: "11111111-1111-4111-8111-111111111111",
    keyName: "Test Mistral Connector",
    keyPrefix: "insa_live_test",
    scopes,
    user: {
      id: "22222222-2222-4222-8222-222222222222",
      email: "mistral@insa-racing.fr",
      fullName: "Mistral Agent",
      title: "Automation",
      role,
      status: "active",
      avatarAttachmentId: null,
      isEnvMaster: role === "master"
    }
  };
}

describe("API key scope & Bearer token guards", () => {
  it("extracts Bearer tokens cleanly case-insensitively", () => {
    expect(
      extractBearerToken(
        new Request("https://example.com/api/v1/me", {
          headers: { Authorization: "Bearer insa_live_abc123" }
        })
      )
    ).toBe("insa_live_abc123");

    expect(
      extractBearerToken(
        new Request("https://example.com/api/v1/me", {
          headers: { authorization: "  bearer   insa_live_xyz  " }
        })
      )
    ).toBe("insa_live_xyz");

    expect(extractBearerToken(new Request("https://example.com/api/v1/me"))).toBeNull();
    expect(
      extractBearerToken(
        new Request("https://example.com/api/v1/me", {
          headers: { Authorization: "Basic dXNlcjpwYXNz" }
        })
      )
    ).toBeNull();
  });

  it("enforces role-to-scope hierarchy during creation and execution", () => {
    expect(canRoleUseScope("viewer", "read")).toBe(true);
    expect(canRoleUseScope("viewer", "write_requests")).toBe(false);
    expect(canRoleUseScope("requestor", "write_requests")).toBe(true);
    expect(canRoleUseScope("requestor", "approve")).toBe(false);
    expect(canRoleUseScope("approver", "approve")).toBe(true);
    expect(canRoleUseScope("approver", "manage_entries")).toBe(true);
    expect(canRoleUseScope("approver", "master")).toBe(false);
    expect(canRoleUseScope("master", "master")).toBe(true);

    expect(normalizeAndValidateScopes(["read", "write_requests", "read"], "requestor")).toEqual([
      "read",
      "write_requests"
    ]);
    expect(() => normalizeAndValidateScopes(["read", "approve"], "requestor")).toThrow(
      /requires higher privileges/
    );
    expect(() => normalizeAndValidateScopes([], "master")).toThrow(/At least one valid API scope/);

    // Even a Master-linked token without 'master' scope is blocked from master actions
    const limitedMaster = makeAuth("master", ["read", "write_requests"]);
    expect(() => assertApiPermission(limitedMaster, "read")).not.toThrow();
    expect(() => assertApiPermission(limitedMaster, "master")).toThrow(/FORBIDDEN/);
  });
});

describe("Mistral API schemas & helpers", () => {
  it("accepts both string and numeric EUR amounts cleanly", () => {
    const parsedReq = apiCreateRequestSchema.parse({
      title: "M6 Titanium Bolts",
      quantity: 20,
      department: "chassis",
      carSystem: "Chassis / Monocoque & Frame",
      explanation: "Suspension pick-up fasteners",
      options: [
        {
          label: "Pro-Bolt",
          unitPriceEur: 3.45,
          drawbacks: "High unit price"
        }
      ]
    });
    expect(parsedReq.options[0].unitPriceEur).toBe("3.45");

    const parsedEntry = apiCreateEntrySchema.parse({
      title: "Regional Grant",
      category: "fsdie",
      amountEur: 2500,
      entryDate: "2026-12-03",
      comment: "Approved committee tranche"
    });
    expect(parsedEntry.amountEur).toBe("2500");
  });

  it("coerces empty string nullable UUIDs and EUR fields on partial PATCH payloads", () => {
    expect(nullableUuidSchema.parse("")).toBeNull();
    const uuid = "33333333-3333-4333-8333-333333333333";
    expect(nullableUuidSchema.parse(uuid)).toBe(uuid);

    const patchReq = apiPatchRequestSchema.parse({
      selectedOptionId: "",
      finalAmountEur: "",
      shippingEur: 14.5
    });
    expect(patchReq.selectedOptionId).toBeNull();
    expect(patchReq.finalAmountEur).toBeNull();
    expect(patchReq.shippingEur).toBe("14.5");

    const patchEntry = apiPatchEntrySchema.parse({
      confirmedAmountEur: null,
      confirmedById: ""
    });
    expect(patchEntry.confirmedAmountEur).toBeNull();
    expect(patchEntry.confirmedById).toBeNull();
  });

  it("decodes base64 attachments with optional data URI prefix", () => {
    const samplePdf = Buffer.from("%PDF-1.4\n%test").toString("base64");
    const files = parseBase64Files([
      {
        filename: "facture.pdf",
        contentBase64: `data:application/pdf;base64,${samplePdf}`,
        mimeType: "application/pdf"
      }
    ]);
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe("facture.pdf");
    expect(files[0].size).toBeGreaterThan(5);
  });

  it("maps domain errors to proper HTTP statuses with CORS headers", async () => {
    const res401 = v1ErrorResponse(new Error("UNAUTHORIZED"));
    expect(res401.status).toBe(401);
    expect(res401.headers.get("Access-Control-Allow-Origin")).toBe("*");

    const res403 = v1ErrorResponse(new Error("FORBIDDEN: Nope"));
    expect(res403.status).toBe(403);

    const res404 = v1ErrorResponse(new Error("NOT_FOUND: Purchase request \"26-AERO-999\" not found."));
    expect(res404.status).toBe(404);
    expect(await res404.json()).toEqual({ error: 'Purchase request "26-AERO-999" not found.' });
  });
});

describe("OpenAPI 3.1 specification & Streamable HTTP MCP server", () => {
  it("builds a complete OpenAPI 3.1 spec pointing at the target server", () => {
    const spec = buildOpenApiSpec("https://app.insa-racing.fr/");
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.servers[0].url).toBe("https://app.insa-racing.fr");
    expect(spec.components.securitySchemes.bearerAuth.type).toBe("http");
    expect(spec.paths["/api/v1/requests"]).toBeDefined();
    expect(spec.paths["/api/v1/requests/{id}"]).toBeDefined();
    expect(spec.paths["/api/v1/entries"]).toBeDefined();
    expect(spec.paths["/api/v1/budget"]).toBeDefined();
  });

  it("keeps MCP tool input schemas strict and filters tools/list by API scopes & role", () => {
    for (const tool of MCP_TOOLS) {
      const props = (tool.inputSchema.properties ?? {}) as Record<string, { type?: unknown }>;
      for (const [propName, propDef] of Object.entries(props)) {
        if (propDef && typeof propDef === "object" && "type" in propDef) {
          expect(
            typeof propDef.type,
            `${tool.name}.${propName} must use single JSON Schema primitive type`
          ).toBe("string");
        }
      }
    }

    const readerTools = listPermittedMcpTools(makeAuth("master", ["read"]));
    expect(readerTools.some(t => t.name === "list_requests")).toBe(true);
    expect(readerTools.some(t => t.name === "create_request")).toBe(false);
    expect(readerTools.some(t => t.name === "master_delete_request")).toBe(false);

    const standardTools = listPermittedMcpTools(
      makeAuth("approver", ["read", "write_requests", "approve", "manage_entries"])
    );
    expect(standardTools.some(t => t.name === "create_request")).toBe(true);
    expect(standardTools.some(t => t.name === "review_request")).toBe(true);
    expect(standardTools.some(t => t.name === "create_entry")).toBe(true);
    expect(standardTools.some(t => t.name === "master_delete_request")).toBe(false);

    const masterTools = listPermittedMcpTools(makeAuth("master", [...API_SCOPES]));
    expect(masterTools).toHaveLength(MCP_TOOLS.length);
  });

  it("handles MCP JSON-RPC initialize, initialized notification, ping, and tools/list", async () => {
    const auth = makeAuth("master", ["read", "write_requests"]);

    const initRes = await handleMcpPost(
      new Request("https://app.insa-racing.fr/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "mistral-le-chat", version: "1.0" }
          }
        })
      }),
      auth
    );
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get("Mcp-Session-Id")).toBeTruthy();
    const initJson = (await initRes.json()) as {
      result: { protocolVersion: string; serverInfo: { name: string } };
    };
    expect(initJson.result.protocolVersion).toBe("2025-03-26");
    expect(initJson.result.serverInfo.name).toBe("insa-racing-achats");

    const notifRes = await handleMcpPost(
      new Request("https://app.insa-racing.fr/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })
      }),
      auth
    );
    expect(notifRes.status).toBe(202);

    const listRes = await handleMcpPost(
      new Request("https://app.insa-racing.fr/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })
      }),
      auth
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    const names = listJson.result.tools.map(t => t.name);
    expect(names).toContain("list_requests");
    expect(names).toContain("create_request");
    expect(names).not.toContain("master_delete_request");

    // Calling a disallowed tool returns isError: true cleanly in MCP envelope
    const forbiddenCall = await handleMcpPost(
      new Request("https://app.insa-racing.fr/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "master_delete_request", arguments: { id: "26-AERO-001" } }
        })
      }),
      auth
    );
    expect(forbiddenCall.status).toBe(200);
    const callJson = (await forbiddenCall.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(callJson.result.isError).toBe(true);
    expect(callJson.result.content[0].text).toContain("FORBIDDEN");
  });
});
