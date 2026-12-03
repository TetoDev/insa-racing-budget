import type { APIEvent } from "@solidjs/start/server";
import {
  apiOptionsResponse,
  handleApiUpdateOrderFees,
  handleBearerRoute,
  readJsonBody
} from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function POST(event: APIEvent) {
  return handleBearerRoute(event, async auth =>
    handleApiUpdateOrderFees(auth, event.params.id, await readJsonBody(event.request))
  );
}
