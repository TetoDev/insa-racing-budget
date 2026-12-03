import type { APIEvent } from "@solidjs/start/server";
import {
  apiOptionsResponse,
  handleApiDeleteRequest,
  handleApiGetRequest,
  handleApiPatchRequest,
  handleBearerRoute,
  readJsonBody
} from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function GET(event: APIEvent) {
  return handleBearerRoute(event, auth => handleApiGetRequest(auth, event.params.id));
}

export function PATCH(event: APIEvent) {
  return handleBearerRoute(event, async auth =>
    handleApiPatchRequest(auth, event.params.id, await readJsonBody(event.request))
  );
}

export function DELETE(event: APIEvent) {
  return handleBearerRoute(event, async auth =>
    handleApiDeleteRequest(auth, event.params.id, await readJsonBody(event.request, true))
  );
}
