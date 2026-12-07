import { createInterface } from "node:readline";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";

// Local stdio MCP. Only the pinned Cue profile and a single caller-specified receipt are readable.
const run = promisify(execFile);
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const tools = [
  {
    name: "cue_telegram_status",
    description: "Verify the open Cue Telegram profile on this PC.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "cue_telegram_receipt",
    description:
      "Read only incoming messages in the verified Cue chat containing this request UUID.",
    inputSchema: {
      type: "object",
      properties: { request_id: { type: "string", format: "uuid" } },
      required: ["request_id"],
      additionalProperties: false,
    },
  },
  {
    name: "cue_telegram_draft",
    description:
      "Prepare a link to an unsent request in the verified Cue bot chat. Opening it lets the owner send.",
    inputSchema: {
      type: "object",
      properties: {
        request_id: { type: "string", format: "uuid" },
        message: { type: "string", maxLength: 2000 },
      },
      required: ["request_id", "message"],
      additionalProperties: false,
    },
  },
];
async function invoke(name, args) {
  if (!tools.some((t) => t.name === name)) throw Error("Unknown tool");
  if (name !== "cue_telegram_status" && !uuid.test(args.request_id))
    throw Error("Request UUID required");
  if (name === "cue_telegram_draft") {
    if (
      typeof args.message !== "string" ||
      !args.message.trim() ||
      args.message.length > 2000
    )
      throw Error("Message required (1–2000 characters)");
    return {
      state: "draft",
      url:
        "https://t.me/manus_ai_agent_bot?text=" +
        encodeURIComponent(args.message + "\nrequest_id: " + args.request_id),
    };
  }
  const root = join(process.env.LOCALAPPDATA, "Agent Hub");
  const release = (
    await readFile(join(root, "active-release.txt"), "utf8")
  ).trim();
  if (!/^[a-f\d]{32}$/i.test(release))
    throw Error("Installed Agent Hub release required");
  const { stdout } = await run(
    join(
      root,
      "releases",
      release,
      "scripts",
      "windows",
      "ReadMessengerReplies.exe",
    ),
    ["Cue", name === "cue_telegram_status" ? "status" : args.request_id],
    {
      encoding: "utf8",
      windowsHide: true,
      timeout: 12000,
      maxBuffer: 1024 * 1024,
    },
  );
  const result = JSON.parse(stdout);
  return {
    recipient: "@manus_ai_agent_bot",
    matched: result.matched,
    receipts: result.matched ? result.rows : [],
  };
}
function send(id, body) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...body }) + "\n");
}
for await (const line of createInterface({ input: process.stdin })) {
  let req;
  try {
    req = JSON.parse(line);
    if (req.id == null) continue;
    if (req.method === "initialize")
      send(req.id, {
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "autoss-telegram", version: "1.0.0" },
        },
      });
    else if (req.method === "tools/list") send(req.id, { result: { tools } });
    else if (req.method === "ping") send(req.id, { result: {} });
    else if (req.method === "tools/call") {
      try {
        const result = await invoke(
          req.params.name,
          req.params.arguments ?? {},
        );
        send(req.id, {
          result: { content: [{ type: "text", text: JSON.stringify(result) }] },
        });
      } catch (e) {
        send(req.id, {
          result: {
            isError: true,
            content: [{ type: "text", text: e.message }],
          },
        });
      }
    } else send(req.id, { error: { code: -32601, message: "Unknown method" } });
  } catch {
    send(req?.id ?? null, {
      error: { code: -32700, message: "Invalid JSON-RPC request" },
    });
  }
}
