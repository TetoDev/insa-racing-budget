import type { APIEvent } from "@solidjs/start/server";
import { authenticateBearerRequest } from "~/server/api-keys";
import { handleMcpPost } from "~/server/mcp";
import { apiOptionsResponse, getApiCorsHeaders } from "~/server/mistral-api";

export function OPTIONS() {
  return apiOptionsResponse();
}

export async function GET(event: APIEvent) {
  try {
    await authenticateBearerRequest(event.request);
  } catch {
    return Response.json(
      { error: "Bearer API key authentication required." },
      {
        status: 401,
        headers: {
          ...getApiCorsHeaders(),
          "WWW-Authenticate": 'Bearer realm="insa-racing-achats"'
        }
      }
    );
  }

  return Response.json(
    {
      error: "Streamable HTTP MCP server accepts JSON-RPC 2.0 via POST /api/mcp."
    },
    {
      status: 405,
      headers: {
        ...getApiCorsHeaders(),
        Allow: "POST, DELETE, OPTIONS"
      }
    }
  );
}

export async function POST(event: APIEvent) {
  try {
    const auth = await authenticateBearerRequest(event.request);
    return handleMcpPost(event.request, auth);
  } catch {
    return Response.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32001, message: "Bearer API key authentication required." }
      },
      {
        status: 401,
        headers: {
          ...getApiCorsHeaders(),
          "WWW-Authenticate": 'Bearer realm="insa-racing-achats"'
        }
      }
    );
  }
}

export async function DELETE(event: APIEvent) {
  try {
    await authenticateBearerRequest(event.request);
    return new Response(null, { status: 204, headers: getApiCorsHeaders() });
  } catch {
    return Response.json(
      { error: "Bearer API key authentication required." },
      {
        status: 401,
        headers: {
          ...getApiCorsHeaders(),
          "WWW-Authenticate": 'Bearer realm="insa-racing-achats"'
        }
      }
    );
  }
}
