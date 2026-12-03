import type { APIEvent } from "@solidjs/start/server";
import { apiOptionsResponse, handleApiListUsers, handleBearerRoute } from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function GET(event: APIEvent) {
  return handleBearerRoute(event, auth => handleApiListUsers(auth));
}
