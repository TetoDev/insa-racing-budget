import type { APIEvent } from "@solidjs/start/server";
import {
  apiOptionsResponse,
  handleApiUpdateDepartmentBudgets,
  handleBearerRoute,
  readJsonBody
} from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function POST(event: APIEvent) {
  return handleBearerRoute(event, async auth => {
    const body = await readJsonBody(event.request);
    return handleApiUpdateDepartmentBudgets(auth, body as Parameters<typeof handleApiUpdateDepartmentBudgets>[1]);
  });
}
