import type { APIEvent } from "@solidjs/start/server";
import { apiOptionsResponse, handleApiGetIdentity, handleBearerRoute } from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function GET(event: APIEvent) {
  return handleBearerRoute(event, auth => handleApiGetIdentity(auth));
}
