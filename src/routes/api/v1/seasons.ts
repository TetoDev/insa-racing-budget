import type { APIEvent } from "@solidjs/start/server";
import { apiOptionsResponse, handleApiListSeasons, handleBearerRoute } from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function GET(event: APIEvent) {
  return handleBearerRoute(event, auth => handleApiListSeasons(auth));
}
