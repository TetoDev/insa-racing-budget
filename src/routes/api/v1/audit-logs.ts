import type { APIEvent } from "@solidjs/start/server";
import { apiOptionsResponse, handleApiListAuditLogs, handleBearerRoute } from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function GET(event: APIEvent) {
  const url = new URL(event.request.url);
  return handleBearerRoute(event, auth =>
    handleApiListAuditLogs(auth, {
      seasonId: url.searchParams.get("seasonId") || undefined,
      action: url.searchParams.get("action") || undefined,
      search: url.searchParams.get("search") || undefined,
      limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined
    })
  );
}
