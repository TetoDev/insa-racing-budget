import type { APIEvent } from "@solidjs/start/server";
import {
  apiOptionsResponse,
  handleApiCommentRequest,
  handleBearerRoute,
  readJsonBody
} from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function POST(event: APIEvent) {
  return handleBearerRoute(event, async auth =>
    handleApiCommentRequest(auth, event.params.id, await readJsonBody(event.request))
  );
}
