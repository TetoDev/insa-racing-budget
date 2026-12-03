import type { APIEvent } from "@solidjs/start/server";
import {
  apiOptionsResponse,
  handleApiCancelOrder,
  handleBearerRoute,
  readJsonBody
} from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function POST(event: APIEvent) {
  return handleBearerRoute(event, async auth =>
    handleApiCancelOrder(auth, event.params.id, await readJsonBody(event.request))
  );
}
