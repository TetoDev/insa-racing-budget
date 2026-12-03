import type { APIEvent } from "@solidjs/start/server";
import {
  apiOptionsResponse,
  handleApiDeleteEntry,
  handleApiGetEntry,
  handleApiPatchEntry,
  handleBearerRoute,
  readJsonBody
} from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function GET(event: APIEvent) {
  return handleBearerRoute(event, auth => handleApiGetEntry(auth, event.params.id));
}

export function PATCH(event: APIEvent) {
  return handleBearerRoute(event, async auth =>
    handleApiPatchEntry(auth, event.params.id, await readJsonBody(event.request))
  );
}

export function DELETE(event: APIEvent) {
  return handleBearerRoute(event, async auth =>
    handleApiDeleteEntry(auth, event.params.id, await readJsonBody(event.request, true))
  );
}
