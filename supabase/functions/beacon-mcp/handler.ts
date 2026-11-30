// Request handler for beacon-mcp (see index.ts for the overview).

import { missingConfig } from "./config.ts";
import { loadAccess, loadUser } from "./beacon.ts";
import {
  authenticate, authorizationServerMetadata, authorize, callback, CORS, json,
  protectedResourceMetadata, register, token, unauthorized,
} from "./oauth.ts";
import { type Ctx, READ_ONLY_ANNOTATIONS, ToolError, TOOLS } from "./tools.ts";

const SUPPORTED_PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SERVER_INFO = { name: "msmm-beacon", title: "MSMM Beacon", version: "1.0.0" };
const INSTRUCTIONS =
  "Read-only access to MSMM Beacon, the firm's project-lifecycle dashboard: project pipeline " +
  "(potential, proposals, awarded, closed out), hot leads and open bids, the invoice tracker, the company " +
  "directory, events, licenses, the sales pipeline, and the signed-in person's own time and leave. " +
  "Results respect the person's Beacon access; call whoami to see what they can read.";
const MAX_RESULT_CHARS = 100_000;

/** Path below the function root: "/beacon-mcp/token" → "/token". */
function routePath(url: URL): string {
  const p = url.pathname.replace(/\/+$/, "");
  const i = p.indexOf("/beacon-mcp");
  const rest = i >= 0 ? p.slice(i + "/beacon-mcp".length) : p;
  return rest || "/";
}

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

type RpcId = string | number | null;
interface RpcRequest { jsonrpc: "2.0"; id?: RpcId; method: string; params?: Record<string, unknown> }

const rpcResult = (id: RpcId, result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: RpcId, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

async function handleRpc(msg: RpcRequest, ctx: Ctx): Promise<unknown | null> {
  const id = msg.id ?? null;
  const isNotification = msg.id === undefined;
  switch (msg.method) {
    case "initialize": {
      const requested = String(msg.params?.protocolVersion ?? "");
      return rpcResult(id, {
        protocolVersion: SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, {
        tools: TOOLS.filter((t) => t.allowed(ctx)).map((t) => ({
          name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
          annotations: { title: t.title, ...READ_ONLY_ANNOTATIONS },
        })),
      });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
      if (!tool.allowed(ctx)) {
        return rpcResult(id, { isError: true, content: [{ type: "text", text: "Your Beacon access doesn't include this area." }] });
      }
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const out = await tool.run(ctx, args);
        let text = JSON.stringify(out, null, 1);
        if (text.length > MAX_RESULT_CHARS) {
          text = text.slice(0, MAX_RESULT_CHARS) + "\n… (truncated — narrow the search or lower the limit)";
        }
        return rpcResult(id, { content: [{ type: "text", text }] });
      } catch (e) {
        const known = e instanceof ToolError;
        if (!known) console.error(`beacon-mcp: tool ${name} failed`, e);
        return rpcResult(id, {
          isError: true,
          content: [{ type: "text", text: known ? e.message : "Beacon could not complete that request. Try again or narrow it." }],
        });
      }
    }
    default:
      if (isNotification || msg.method?.startsWith("notifications/")) return null;
      return rpcError(id, -32601, `Method not found: ${msg.method}`);
  }
}

async function mcp(req: Request): Promise<Response> {
  if (req.method === "GET" || req.method === "DELETE") {
    // Stateless server: no standalone SSE stream and no sessions to end.
    return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
  }
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });

  const userId = await authenticate(req);
  if (!userId) return unauthorized();
  const user = await loadUser(userId);
  if (!user || !user.is_enabled) return unauthorized("This Beacon user is no longer enabled.");
  const ctx: Ctx = { user, access: await loadAccess(user) };

  let body: unknown;
  try { body = await req.json(); } catch { return json(rpcError(null, -32700, "Parse error"), 400); }

  const messages = (Array.isArray(body) ? body : [body]) as RpcRequest[];
  const replies: unknown[] = [];
  for (const m of messages) {
    if (!m || typeof m !== "object" || typeof m.method !== "string") {
      // Responses from the client (to server requests we never send) are ignored.
      if (m && typeof m === "object" && ("result" in m || "error" in m)) continue;
      replies.push(rpcError(null, -32600, "Invalid request"));
      continue;
    }
    const r = await handleRpc(m, ctx);
    if (r) replies.push(r);
  }
  if (!replies.length) return new Response(null, { status: 202, headers: CORS });
  return json(Array.isArray(body) ? replies : replies[0]);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  const missing = missingConfig();
  if (missing.length) {
    console.error("beacon-mcp: missing configuration", missing);
    return json({ error: "server_misconfigured", error_description: "The Beacon MCP server is not configured yet." }, 503);
  }

  const url = new URL(req.url);
  const path = routePath(url);
  try {
    if (path.startsWith("/.well-known/oauth-protected-resource")) return protectedResourceMetadata();
    if (path.startsWith("/.well-known/oauth-authorization-server") ||
        path.startsWith("/.well-known/openid-configuration")) return authorizationServerMetadata();
    if (path === "/register" && req.method === "POST") return await register(req);
    if (path === "/authorize" && req.method === "GET") return await authorize(url);
    if (path === "/callback" && req.method === "GET") return await callback(url);
    if (path === "/token" && req.method === "POST") return await token(req);
    if (path === "/" || path === "/mcp") return await mcp(req);
    return json({ error: "not_found" }, 404);
  } catch (e) {
    console.error("beacon-mcp: unhandled error", path, e);
    return json({ error: "server_error" }, 500);
  }
}
