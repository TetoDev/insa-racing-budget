import type { APIEvent } from "@solidjs/start/server";
import {
  apiOptionsResponse,
  handleApiCreateEntry,
  handleApiListEntries,
  handleBearerRoute,
  readJsonBody
} from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function GET(event: APIEvent) {
  const url = new URL(event.request.url);
  return handleBearerRoute(event, auth =>
    handleApiListEntries(auth, {
      seasonId: url.searchParams.get("seasonId") || undefined,
      status: url.searchParams.get("status") || undefined,
      category: url.searchParams.get("category") || undefined,
      search: url.searchParams.get("search") || undefined
    })
  );
}

export function POST(event: APIEvent) {
  return handleBearerRoute(
    event,
    async auth => handleApiCreateEntry(auth, await readJsonBody(event.request)),
    201
  );
}
