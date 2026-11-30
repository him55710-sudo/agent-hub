import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { cloudId, equalSecret, type CloudEvent } from "./cloud-poke-protocol";
import { cloudPokeReady, markCloudPokeConnection, receiveCloudResult } from "./cloud-poke-store";

export function createCloudPokeMcp(receive = receiveCloudResult) {
return async function cloudPokeMcp(request: Request) {
  const email = process.env.AUTOSS_POKE_OWNER?.trim().toLowerCase() || "";
  if (!cloudPokeReady(email) || !equalSecret(request.headers.get("authorization"), "Bearer " + (process.env.AUTOSS_POKE_MCP_KEY?.trim() || "")))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (request.headers.get("origin")) {
    const origin = new URL(process.env.NEXTAUTH_URL!).origin;
    if (request.headers.get("origin") !== origin) return new Response(null, { status: 403 });
  }
  const server = new Server({ name: "autoss-poke-results", version: "1.0.0" }, { capabilities: { tools: {} } });
  // Only an authenticated Poke discovery counts as a connection, not our own health probe.
  const provider = request.headers.get("x-poke-user-id");
  if (provider) await markCloudPokeConnection(email, provider).catch(() => undefined);
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{
    name: "autoss_submit_result", description: "Return Poke's actual response to an existing autoss server request. Submit approval questions before proceeding with actions requiring owner consent. This cannot approve anything or impersonate another agent.",
    inputSchema: { type: "object", additionalProperties: false,
      properties: { request_id: { type: "string" }, callback_token: { type: "string" }, event_id: { type: "string" },
        kind: { type: "string", enum: ["progress", "approval", "final"] }, text: { type: "string", maxLength: 20000 } },
      required: ["request_id", "callback_token", "event_id", "kind", "text"] },
  }] }));
  server.setRequestHandler(CallToolRequestSchema, async req => {
    try {
      const args = req.params.arguments;
      if (req.params.name !== "autoss_submit_result" || !args || !cloudId(args.request_id) || !cloudId(args.event_id) ||
          typeof args.callback_token !== "string" || typeof args.text !== "string" || !["progress", "approval", "final"].includes(String(args.kind))) throw Error("Invalid tool arguments");
      const job = await receive(email, args.request_id, args.callback_token, { id: args.event_id,
        kind: args.kind as CloudEvent["kind"], text: args.text, at: new Date().toISOString(),
        providerUser: request.headers.get("x-poke-user-id")?.slice(0, 100) || "authenticated-poke" });
      return { content: [{ type: "text", text: JSON.stringify({ saved: true, request_id: job.id, state: job.state }) }] };
    } catch { return { isError: true, content: [{ type: "text", text: "Result rejected. Check the original request ID, capability, event ID and request status. No approval was granted." }] }; }
  });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 96000 });
  await server.connect(transport);
  try { return await transport.handleRequest(request); }
  finally { await server.close(); }
};
}
export const cloudPokeMcp = createCloudPokeMcp();
