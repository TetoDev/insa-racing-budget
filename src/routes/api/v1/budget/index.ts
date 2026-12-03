import type { APIEvent } from "@solidjs/start/server";
import type { RatePeriod } from "~/lib/constants";
import { apiOptionsResponse, handleApiGetBudget, handleBearerRoute } from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export function GET(event: APIEvent) {
  const url = new URL(event.request.url);
  const incSpend = url.searchParams.get("includeSpendings");
  const incEntries = url.searchParams.get("includeEntries");
  return handleBearerRoute(event, auth =>
    handleApiGetBudget(auth, {
      seasonId: url.searchParams.get("seasonId") || undefined,
      periodUnit: (url.searchParams.get("periodUnit") as RatePeriod) || undefined,
      fromDate: url.searchParams.get("fromDate") || undefined,
      toDate: url.searchParams.get("toDate") || undefined,
      includeSpendings: incSpend === null ? true : incSpend !== "false",
      includeEntries: incEntries === null ? true : incEntries !== "false"
    })
  );
}
