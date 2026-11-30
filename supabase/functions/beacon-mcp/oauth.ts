// OAuth 2.1 authorization server for the MCP connector, with Microsoft Entra
// as the identity provider.
//
// Why a proxy instead of pointing Claude at Entra directly: Claude registers
// itself with Dynamic Client Registration (RFC 7591) and sends RFC 8707
// `resource` indicators. Entra supports neither, so this function is the
// authorization server Claude talks to, and it sends the person to Entra to
// sign in. After Entra confirms who they are, the email is matched to an
// enabled beacon_v2.users row; anyone else is refused.
//
// Flow:
//   Claude ─POST /register──────────────▶ client_id (signed, stateless)
//   Claude ─GET  /authorize (PKCE)──────▶ 302 to Entra (state = signed login state)
//   Entra  ─GET  /callback?code─────────▶ exchange with Entra, match Beacon user,
//                                          302 back to Claude with our own code
//   Claude ─POST /token (code+verifier)─▶ access token (1h) + refresh token (30d)

import { decodeJwt } from "npm:jose@5.9.6";
import {
  ACCESS_TOKEN_TTL, ALLOW_LOOPBACK_REDIRECTS, ALLOWED_REDIRECTS, CODE_TTL, ENTRA_AUTHORITY,
  ENTRA_CLIENT_ID, ENTRA_CLIENT_SECRET, ENTRA_TENANT_ID, LOGIN_STATE_TTL,
  PUBLIC_URL, REFRESH_TOKEN_TTL,
} from "./config.ts";
import { findUserByEmail, loadUser } from "./beacon.ts";
import { sha256base64url, sign, verify } from "./tokens.ts";

export const SCOPE = "beacon.read";

export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id",
  "Access-Control-Expose-Headers": "www-authenticate, mcp-session-id",
  "Access-Control-Max-Age": "86400",
};

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store", ...extra },
  });
}

function oauthError(error: string, description: string, status = 400): Response {
  return json({ error, error_description: description }, status);
}

function htmlPage(title: string, message: string, status = 400): Response {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>${esc(title)}</title><body style="font:16px system-ui;max-width:32rem;margin:15vh auto;padding:0 16px">` +
      `<h1 style="font-size:1.3rem">${esc(title)}</h1><p>${esc(message)}</p></body>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

export const resourceMetadataUrl = () => `${PUBLIC_URL}/.well-known/oauth-protected-resource`;

export function protectedResourceMetadata(): Response {
  return json({
    resource: PUBLIC_URL,
    authorization_servers: [PUBLIC_URL],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: "MSMM Beacon",
  });
}

export function authorizationServerMetadata(): Response {
  return json({
    issuer: PUBLIC_URL,
    authorization_endpoint: `${PUBLIC_URL}/authorize`,
    token_endpoint: `${PUBLIC_URL}/token`,
    registration_endpoint: `${PUBLIC_URL}/register`,
    scopes_supported: [SCOPE],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: false,
  });
}

// ---------------------------------------------------------------------------
// Redirect URI policy
// ---------------------------------------------------------------------------

function redirectAllowed(uri: string): boolean {
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (u.hash) return false;
  if (ALLOWED_REDIRECTS.includes(uri)) return true;
  if (ALLOW_LOOPBACK_REDIRECTS && u.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return true;
  return false;
}

const sameResource = (r: string | null) =>
  !r || r.replace(/\/+$/, "") === PUBLIC_URL;

// ---------------------------------------------------------------------------
// POST /register — Dynamic Client Registration. Stateless: the client_id is a
// signed record of the approved redirect URIs.
// ---------------------------------------------------------------------------

export async function register(req: Request): Promise<Response> {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return oauthError("invalid_client_metadata", "Body must be JSON."); }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u) => typeof u === "string") as string[] : [];
  if (!uris.length) return oauthError("invalid_redirect_uri", "redirect_uris is required.");
  const bad = uris.filter((u) => !redirectAllowed(u));
  if (bad.length) return oauthError("invalid_redirect_uri", `Redirect URI not allowed: ${bad.join(", ")}`);
  const clientName = typeof body.client_name === "string" ? body.client_name.slice(0, 100) : "MCP client";
  const client_id = await sign("client", { ru: uris, cn: clientName }, null);
  return json({
    client_id,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: SCOPE,
  }, 201);
}

async function loadClient(clientId: string | null) {
  const c = await verify<{ ru: string[]; cn: string }>("client", clientId);
  return c && Array.isArray(c.ru) ? c : null;
}

// ---------------------------------------------------------------------------
// GET /authorize — validate the request, then hand the person to Entra.
// ---------------------------------------------------------------------------

const entraBase = () => `${ENTRA_AUTHORITY}/${ENTRA_TENANT_ID}/oauth2/v2.0`;
const callbackUrl = () => `${PUBLIC_URL}/callback`;

function redirectWithError(redirectUri: string, state: string | null, error: string, description: string) {
  const u = new URL(redirectUri);
  u.searchParams.set("error", error);
  u.searchParams.set("error_description", description);
  if (state) u.searchParams.set("state", state);
  u.searchParams.set("iss", PUBLIC_URL);
  return Response.redirect(u.toString(), 302);
}

export async function authorize(url: URL): Promise<Response> {
  const p = url.searchParams;
  const client = await loadClient(p.get("client_id"));
  const redirectUri = p.get("redirect_uri") ?? "";
  // Until the client and redirect URI check out, errors must not redirect.
  if (!client) return htmlPage("Unknown client", "This connector registration is not valid. Remove the connector and add it again.");
  if (!client.ru.includes(redirectUri) || !redirectAllowed(redirectUri)) {
    return htmlPage("Redirect not allowed", "The connector asked to return to an address that was not registered.");
  }
  const state = p.get("state");
  if (p.get("response_type") !== "code") return redirectWithError(redirectUri, state, "unsupported_response_type", "Only response_type=code is supported.");
  const challenge = p.get("code_challenge");
  if (!challenge || p.get("code_challenge_method") !== "S256") {
    return redirectWithError(redirectUri, state, "invalid_request", "PKCE with S256 is required.");
  }
  if (!sameResource(p.get("resource"))) return redirectWithError(redirectUri, state, "invalid_target", "Unknown resource.");

  const nonce = crypto.randomUUID();
  const login = await sign("login", {
    cid: p.get("client_id"), ru: redirectUri, st: state, cc: challenge, n: nonce,
  }, LOGIN_STATE_TTL);

  const entra = new URL(`${entraBase()}/authorize`);
  entra.searchParams.set("client_id", ENTRA_CLIENT_ID);
  entra.searchParams.set("response_type", "code");
  entra.searchParams.set("redirect_uri", callbackUrl());
  entra.searchParams.set("response_mode", "query");
  entra.searchParams.set("scope", "openid profile email");
  entra.searchParams.set("state", login);
  entra.searchParams.set("nonce", nonce);
  entra.searchParams.set("prompt", "select_account");
  return Response.redirect(entra.toString(), 302);
}

// ---------------------------------------------------------------------------
// GET /callback — Entra returns here. Exchange its code, find the Beacon user,
// and send the person back to Claude with our own one-time code.
// ---------------------------------------------------------------------------

interface LoginState { cid: string; ru: string; st: string | null; cc: string; n: string }

export async function callback(url: URL): Promise<Response> {
  const p = url.searchParams;
  const login = await verify<LoginState>("login", p.get("state"));
  if (!login) return htmlPage("Sign-in expired", "This sign-in link is no longer valid. Go back to Claude and connect again.");

  if (p.get("error")) {
    return redirectWithError(login.ru, login.st, "access_denied", p.get("error_description") ?? "Microsoft sign-in was cancelled.");
  }
  const code = p.get("code");
  if (!code) return redirectWithError(login.ru, login.st, "server_error", "Microsoft did not return a code.");

  const tokenRes = await fetch(`${entraBase()}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: ENTRA_CLIENT_ID,
      client_secret: ENTRA_CLIENT_SECRET,
      grant_type: "authorization_code",
      code,
      redirect_uri: callbackUrl(),
      scope: "openid profile email",
    }),
  });
  const tokens = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || typeof tokens.id_token !== "string") {
    console.error("beacon-mcp: Entra token exchange failed", tokenRes.status, tokens.error, tokens.error_description);
    return redirectWithError(login.ru, login.st, "server_error", "Microsoft sign-in could not be completed.");
  }

  // The ID token came straight from Entra's token endpoint over TLS in exchange
  // for our client secret (OIDC Core 3.1.3.7), so its claims are trusted; the
  // checks below make sure it is for this app, this tenant and this request.
  const id = decodeJwt(tokens.id_token) as Record<string, unknown>;
  const expectedIss = `${ENTRA_AUTHORITY}/${ENTRA_TENANT_ID}/v2.0`;
  if (id.aud !== ENTRA_CLIENT_ID || id.tid !== ENTRA_TENANT_ID || id.iss !== expectedIss || id.nonce !== login.n) {
    console.error("beacon-mcp: ID token claims rejected", { aud: id.aud, tid: id.tid, iss: id.iss });
    return redirectWithError(login.ru, login.st, "access_denied", "That Microsoft account is not part of the MSMM organization.");
  }

  const emails = [id.email, id.preferred_username, id.upn].filter((v): v is string => typeof v === "string");
  const user = await findUserByEmail(emails);
  if (!user || !user.is_enabled) {
    return htmlPage(
      "No Beacon access",
      `${emails[0] ?? "This account"} is not an enabled Beacon user. Ask a Beacon admin to add you, then connect again.`,
      403,
    );
  }

  const ourCode = await sign("code", {
    cid: login.cid, ru: login.ru, cc: login.cc, oid: id.oid ?? null,
  }, CODE_TTL, user.id);
  const back = new URL(login.ru);
  back.searchParams.set("code", ourCode);
  if (login.st) back.searchParams.set("state", login.st);
  back.searchParams.set("iss", PUBLIC_URL);
  return Response.redirect(back.toString(), 302);
}

// ---------------------------------------------------------------------------
// POST /token
// ---------------------------------------------------------------------------

async function issueTokens(userId: string, clientId: string, oid: unknown): Promise<Response> {
  const access_token = await sign("access", { cid: clientId, scope: SCOPE, oid }, ACCESS_TOKEN_TTL, userId);
  const refresh_token = await sign("refresh", { cid: clientId, oid }, REFRESH_TOKEN_TTL, userId);
  return json({ access_token, token_type: "Bearer", expires_in: ACCESS_TOKEN_TTL, refresh_token, scope: SCOPE });
}

export async function token(req: Request): Promise<Response> {
  const form = new URLSearchParams(await req.text());
  const clientId = form.get("client_id");
  const client = await loadClient(clientId);
  if (!client) return oauthError("invalid_client", "Unknown client_id.", 401);
  if (!sameResource(form.get("resource"))) return oauthError("invalid_target", "Unknown resource.");

  const grant = form.get("grant_type");
  if (grant === "authorization_code") {
    const code = await verify<{ cid: string; ru: string; cc: string; oid: unknown }>("code", form.get("code"));
    if (!code || code.cid !== clientId) return oauthError("invalid_grant", "The code is invalid or expired.");
    if (form.get("redirect_uri") !== code.ru) return oauthError("invalid_grant", "redirect_uri does not match.");
    const verifier = form.get("code_verifier") ?? "";
    if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier) || (await sha256base64url(verifier)) !== code.cc) {
      return oauthError("invalid_grant", "PKCE verification failed.");
    }
    return issueTokens(code.sub!, clientId!, code.oid);
  }

  if (grant === "refresh_token") {
    const rt = await verify<{ cid: string; oid: unknown }>("refresh", form.get("refresh_token"));
    if (!rt || rt.cid !== clientId) return oauthError("invalid_grant", "The refresh token is invalid or expired.");
    // Re-check on every refresh so a disabled or removed Beacon user loses access.
    const user = await loadUser(rt.sub!);
    if (!user || !user.is_enabled) return oauthError("invalid_grant", "This Beacon user is no longer enabled.");
    return issueTokens(user.id, clientId!, rt.oid);
  }

  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

/** The Beacon user id behind a bearer token, or null. */
export async function authenticate(req: Request): Promise<string | null> {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  const at = await verify<{ scope: string }>("access", m?.[1]);
  return at?.sub ?? null;
}

export function unauthorized(description = "Sign in to Beacon to continue."): Response {
  return json({ error: "invalid_token", error_description: description }, 401, {
    "www-authenticate":
      `Bearer resource_metadata="${resourceMetadataUrl()}", scope="${SCOPE}", error="invalid_token", error_description="${description}"`,
  });
}
