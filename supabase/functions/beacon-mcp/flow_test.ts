// End-to-end test of beacon-mcp against fake Supabase (PostgREST) and fake
// Microsoft Entra servers. Nothing real is contacted.
//
//   cd supabase/functions/beacon-mcp && deno test -A flow_test.ts

import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import { SignJWT } from "npm:jose@5.9.6";

const FN_PORT = 18431, MOCK_PORT = 18432;
const BASE = `http://localhost:${FN_PORT}`;
const MOCK = `http://localhost:${MOCK_PORT}`;
const TENANT = "11111111-1111-1111-1111-111111111111";
const ENTRA_APP = "22222222-2222-2222-2222-222222222222";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

// ---- fake data --------------------------------------------------------------
const USERS = [
  { id: "u-admin", email: "Pat_Admin@msmmeng.com", first_name: "Pat", last_name: "Admin", display_name: null, short_name: null, department: "Exec", role: "Admin", is_enabled: true },
  { id: "u-user", email: "sam@msmmeng.com", first_name: "Sam", last_name: "User", display_name: null, short_name: null, department: "Eng", role: "User", is_enabled: true },
  { id: "u-off", email: "gone@msmmeng.com", first_name: "Gone", last_name: "Away", display_name: null, short_name: null, department: "Eng", role: "User", is_enabled: false },
];
const TABLES: Record<string, Record<string, unknown>[]> = {
  users: USERS,
  // Sam can only see Time & Leave + Directory.
  user_access: [{ user_id: "u-user", mode: "custom", grants: ["workflow.workspace", "page.directory"], seen: ["workflow.engineering", "workflow.workspace", "page.directory", "page.projects", "workflow.marketing"] }],
  projects: [{ id: "p1", status: "awarded", year: 2026, project_number: "2026-001", project_name: "Levee Study", client_id: "c1", prime_company_id: null, deleted_at: null }],
  companies: [{ id: "c1", name: "Parish of Orleans" }],
  contacts: [{ company_id: "c1", name: "Jo Client", ord: 1 }],
  project_pms: [{ project_id: "p1", user_id: "u-admin" }],
  project_subs: [], project_invoice_links: [], anticipated_invoice: [],
  timesheet_days: [], leave_balances: [], leave_requests: [],
};
const requests: string[] = [];

function unescapeLike(v: string) { return v.replace(/\\(.)/g, "$1"); }

// ---- fake PostgREST + Entra -------------------------------------------------
let entraEmail = "pat_admin@MSMMENG.com";
let entraTenant = TENANT;
const mock = Deno.serve({ port: MOCK_PORT, onListen() {} }, async (req) => {
  const url = new URL(req.url);
  requests.push(`${req.method} ${url.pathname}${url.search}`);
  if (url.pathname === `/${TENANT}/oauth2/v2.0/token`) {
    const form = new URLSearchParams(await req.text());
    if (form.get("client_secret") !== "entra-secret" || form.get("code") !== "entra-code") {
      return Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    const id_token = await new SignJWT({
      aud: ENTRA_APP, tid: entraTenant, iss: `${MOCK}/${TENANT}/v2.0`, nonce: lastNonce,
      preferred_username: entraEmail, oid: "entra-oid-1",
    }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("x".repeat(32)));
    return Response.json({ id_token, access_token: "ignored" });
  }
  const m = /^\/rest\/v1\/(\w+)$/.exec(url.pathname);
  if (m) {
    assertEquals(req.headers.get("accept-profile"), "beacon_v2");
    let rows = [...(TABLES[m[1]] ?? [])];
    for (const [k, v] of url.searchParams) {
      if (["select", "order", "limit", "or"].includes(k)) continue;
      if (v.startsWith("eq.")) rows = rows.filter((r) => String(r[k]) === v.slice(3));
      else if (v.startsWith("ilike.")) {
        const want = unescapeLike(v.slice(6)).toLowerCase();
        rows = rows.filter((r) => String(r[k] ?? "").toLowerCase() === want);
      } else if (v.startsWith("in.(")) {
        const set = v.slice(4, -1).split(",").map((s) => s.replace(/^"|"$/g, ""));
        rows = rows.filter((r) => set.includes(String(r[k])));
      } else if (v === "is.null") rows = rows.filter((r) => r[k] == null);
    }
    if ((req.headers.get("accept") ?? "").includes("vnd.pgrst.object")) {
      if (rows.length > 1) return Response.json({ message: "multiple" }, { status: 406 });
      return rows.length ? Response.json(rows[0]) : Response.json({ code: "PGRST116", message: "0 rows" }, { status: 406 });
    }
    return Response.json(rows);
  }
  return new Response("not found", { status: 404 });
});
let lastNonce = "";

// ---- the function under test (env must be set before it is imported) -----
Object.entries({
  SUPABASE_URL: MOCK, SUPABASE_SERVICE_ROLE_KEY: "service-role",
  ENTRA_TENANT_ID: TENANT, ENTRA_CLIENT_ID: ENTRA_APP, ENTRA_CLIENT_SECRET: "entra-secret",
  ENTRA_AUTHORITY: MOCK, MCP_SIGNING_SECRET: "s".repeat(48), MCP_PUBLIC_URL: BASE,
}).forEach(([k, v]) => Deno.env.set(k, v));
const { handler } = await import("./handler.ts");
const fn = Deno.serve({ port: FN_PORT, onListen() {} }, handler);

async function pkce() {
  const verifier = crypto.randomUUID() + crypto.randomUUID();
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { verifier, challenge };
}

async function signIn(): Promise<{ status: number; code?: string; clientId: string; verifier: string; location?: string; body?: string }> {
  const reg = await fetch(`${BASE}/register`, { method: "POST", body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT] }) });
  assertEquals(reg.status, 201);
  const { client_id } = await reg.json();
  const { verifier, challenge } = await pkce();
  const auth = new URL(`${BASE}/authorize`);
  Object.entries({ response_type: "code", client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "claude-state", resource: BASE, scope: "beacon.read" })
    .forEach(([k, v]) => auth.searchParams.set(k, v));
  const r1 = await fetch(auth, { redirect: "manual" });
  assertEquals(r1.status, 302);
  const toEntra = new URL(r1.headers.get("location")!);
  assertEquals(toEntra.origin + toEntra.pathname, `${MOCK}/${TENANT}/oauth2/v2.0/authorize`);
  assertEquals(toEntra.searchParams.get("redirect_uri"), `${BASE}/callback`);
  lastNonce = toEntra.searchParams.get("nonce")!;
  const cb = await fetch(`${BASE}/callback?code=entra-code&state=${encodeURIComponent(toEntra.searchParams.get("state")!)}`, { redirect: "manual" });
  if (cb.status !== 302) return { status: cb.status, clientId: client_id, verifier, body: await cb.text() };
  const back = new URL(cb.headers.get("location")!);
  return { status: 302, code: back.searchParams.get("code") ?? undefined, clientId: client_id, verifier, location: back.toString() };
}

async function tokenReq(params: Record<string, string>) {
  const r = await fetch(`${BASE}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  return { status: r.status, body: await r.json() };
}

async function rpc(token: string, method: string, params: unknown = {}, id: number | undefined = 1) {
  const r = await fetch(`${BASE}/`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params }),
  });
  return { status: r.status, body: r.status === 202 ? null : await r.json() };
}

Deno.test({ name: "beacon-mcp end to end", sanitizeOps: false, sanitizeResources: false }, async (t) => {
  try {

    await t.step("discovery", async () => {
      const prm = await (await fetch(`${BASE}/.well-known/oauth-protected-resource`)).json();
      assertEquals(prm.resource, BASE);
      assertEquals(prm.authorization_servers, [BASE]);
      for (const p of ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) {
        const as = await (await fetch(BASE + p)).json();
        assertEquals(as.issuer, BASE);
        assertEquals(as.code_challenge_methods_supported, ["S256"]);
        assertEquals(as.registration_endpoint, `${BASE}/register`);
      }
    });

    await t.step("unauthenticated MCP call gets 401 pointing at metadata", async () => {
      const r = await fetch(`${BASE}/`, { method: "POST", body: "{}" });
      assertEquals(r.status, 401);
      assertMatch(r.headers.get("www-authenticate")!, /resource_metadata="http:\/\/localhost:\d+\/\.well-known\/oauth-protected-resource"/);
      await r.body?.cancel();
    });

    await t.step("registration rejects foreign redirect URIs", async () => {
      const r = await fetch(`${BASE}/register`, { method: "POST", body: JSON.stringify({ redirect_uris: ["https://evil.example/cb"] }) });
      assertEquals(r.status, 400);
      await r.body?.cancel();
    });

    let access = "", refresh = "", clientId = "";
    await t.step("admin signs in through Entra (email matched case-insensitively, underscore literal)", async () => {
      const s = await signIn();
      assertEquals(s.status, 302);
      assert(s.location!.startsWith(REDIRECT));
      assertEquals(new URL(s.location!).searchParams.get("state"), "claude-state");
      clientId = s.clientId;

      const bad = await tokenReq({ grant_type: "authorization_code", code: s.code!, client_id: s.clientId, redirect_uri: REDIRECT, code_verifier: "x".repeat(50) });
      assertEquals(bad.status, 400);
      assertEquals(bad.body.error, "invalid_grant");

      const ok = await tokenReq({ grant_type: "authorization_code", code: s.code!, client_id: s.clientId, redirect_uri: REDIRECT, code_verifier: s.verifier, resource: BASE });
      assertEquals(ok.status, 200, JSON.stringify(ok.body));
      access = ok.body.access_token; refresh = ok.body.refresh_token;
      assertEquals(ok.body.token_type, "Bearer");
    });

    await t.step("MCP initialize, list and call", async () => {
      const init = await rpc(access, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
      assertEquals(init.body.result.protocolVersion, "2025-06-18");
      assertEquals(init.body.result.serverInfo.name, "msmm-beacon");
      const note = await rpc(access, "notifications/initialized", {}, undefined);
      assertEquals(note.status, 202);
      const list = await rpc(access, "tools/list");
      const names = list.body.result.tools.map((t: { name: string }) => t.name);
      for (const n of ["whoami", "search_projects", "get_project", "list_invoices", "search_directory", "my_time_and_leave"]) assert(names.includes(n), n);
      assert(list.body.result.tools.every((t: { annotations: { readOnlyHint: boolean } }) => t.annotations.readOnlyHint));

      const who = JSON.parse((await rpc(access, "tools/call", { name: "whoami", arguments: {} })).body.result.content[0].text);
      assertEquals(who.role, "Admin");
      const proj = JSON.parse((await rpc(access, "tools/call", { name: "get_project", arguments: { project_number: "2026-001" } })).body.result.content[0].text);
      assertEquals(proj.project_name, "Levee Study");
      assertEquals(proj.client, "Parish of Orleans");
      assertEquals(proj.project_managers, ["Pat Admin"]);
      const err = await rpc(access, "tools/call", { name: "list_events", arguments: { start: "nope" } });
      assert(err.body.result.isError);
    });

    await t.step("refresh token works and rotates", async () => {
      const r = await tokenReq({ grant_type: "refresh_token", refresh_token: refresh, client_id: clientId });
      assertEquals(r.status, 200);
      assert(r.body.access_token);
      const wrongType = await tokenReq({ grant_type: "refresh_token", refresh_token: access, client_id: clientId });
      assertEquals(wrongType.status, 400);
      const asBearer = await rpc(refresh, "tools/list");
      assertEquals(asBearer.status, 401);
    });

    await t.step("restricted user only sees what Beacon grants them", async () => {
      entraEmail = "sam@msmmeng.com";
      const s = await signIn();
      const ok = await tokenReq({ grant_type: "authorization_code", code: s.code!, client_id: s.clientId, redirect_uri: REDIRECT, code_verifier: s.verifier });
      const names = (await rpc(ok.body.access_token, "tools/list")).body.result.tools.map((t: { name: string }) => t.name).sort();
      assertEquals(names, ["my_time_and_leave", "search_directory", "whoami"]);
      const denied = await rpc(ok.body.access_token, "tools/call", { name: "search_projects", arguments: {} });
      assert(denied.body.result.isError);
      const other = await rpc(ok.body.access_token, "tools/call", { name: "my_time_and_leave", arguments: { user_email: "Pat_Admin@msmmeng.com" } });
      assert(other.body.result.isError);
    });

    await t.step("disabled, unknown and other-tenant accounts are refused", async () => {
      entraEmail = "gone@msmmeng.com";
      assertEquals((await signIn()).status, 403);
      entraEmail = "stranger@msmmeng.com";
      assertEquals((await signIn()).status, 403);
      entraEmail = "pat_admin@msmmeng.com"; entraTenant = "33333333-3333-3333-3333-333333333333";
      const s = await signIn();
      assertEquals(s.status, 302);
      assertEquals(new URL(s.location!).searchParams.get("error"), "access_denied");
      entraTenant = TENANT;
    });
  } finally {
    await fn.shutdown();
    await mock.shutdown();
  }
});
