import type { APIEvent } from "@solidjs/start/server";
import {
  apiOptionsResponse,
  handleApiMarkRequestBought,
  handleBearerRoute,
  readJsonBody
} from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function POST(event: APIEvent) {
  return handleBearerRoute(event, async auth =>
    handleApiMarkRequestBought(auth, event.params.id, await readJsonBody(event.request, true))
  );
}
