import type { APIEvent } from "@solidjs/start/server";
import { apiOptionsResponse, v1JsonResponse } from "~/server/mistral-api";
import { buildOpenApiSpec } from "~/server/openapi";

export function OPTIONS() {
  return apiOptionsResponse();
}

export async function GET(event: APIEvent) {
  const url = new URL(event.request.url);
  const proto =
    event.request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    url.protocol.replace(":", "");
  const host = event.request.headers.get("x-forwarded-host") || event.request.headers.get("host");
  const origin = host ? `${proto}://${host}` : url.origin;
  return v1JsonResponse(buildOpenApiSpec(origin));
}
