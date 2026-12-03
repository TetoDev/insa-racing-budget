import type { APIEvent } from "@solidjs/start/server";
import {
  apiOptionsResponse,
  handleApiCreateRequest,
  handleApiListRequests,
  handleBearerRoute,
  readJsonBody
} from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function GET(event: APIEvent) {
  const url = new URL(event.request.url);
  return handleBearerRoute(event, auth =>
    handleApiListRequests(auth, {
      seasonId: url.searchParams.get("seasonId") || undefined,
      department: url.searchParams.get("department") || undefined,
      status: url.searchParams.get("status") || undefined,
      search: url.searchParams.get("search") || undefined
    })
  );
}

export function POST(event: APIEvent) {
  return handleBearerRoute(
    event,
    async auth => handleApiCreateRequest(auth, await readJsonBody(event.request)),
    201
  );
}
