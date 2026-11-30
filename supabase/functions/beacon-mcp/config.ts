// Runtime configuration for beacon-mcp. Every value comes from Edge Function
// secrets (supabase secrets set ...) or the variables Supabase injects.

function env(name: string, fallback = ""): string {
  return (Deno.env.get(name) ?? fallback).trim();
}

export const SUPABASE_URL = env("SUPABASE_URL");
export const SERVICE_ROLE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");

// Microsoft Entra app registration (single tenant, web platform, client secret).
export const ENTRA_TENANT_ID = env("ENTRA_TENANT_ID");
export const ENTRA_CLIENT_ID = env("ENTRA_CLIENT_ID");
export const ENTRA_CLIENT_SECRET = env("ENTRA_CLIENT_SECRET");
// Sign-in host. Only changed for tests or sovereign clouds.
export const ENTRA_AUTHORITY = env("ENTRA_AUTHORITY", "https://login.microsoftonline.com").replace(/\/+$/, "");

// HMAC key for every token this server issues (client ids, codes, access and
// refresh tokens). 32+ random bytes. Rotating it signs everyone out.
export const SIGNING_SECRET = env("MCP_SIGNING_SECRET");

// Public URL of this function, e.g. https://<ref>.supabase.co/functions/v1/beacon-mcp
// It is both the MCP endpoint and the OAuth issuer. Defaults from SUPABASE_URL.
export const PUBLIC_URL = env(
  "MCP_PUBLIC_URL",
  SUPABASE_URL ? `${SUPABASE_URL.replace(/\/+$/, "")}/functions/v1/beacon-mcp` : "",
).replace(/\/+$/, "");

// Where OAuth clients may send users back to. Claude's hosted callback, plus
// loopback addresses for Claude Code / Claude Desktop / MCP Inspector.
export const ALLOWED_REDIRECTS = env(
  "MCP_ALLOWED_REDIRECTS",
  "https://claude.ai/api/mcp/auth_callback,https://claude.com/api/mcp/auth_callback",
).split(",").map((s) => s.trim()).filter(Boolean);
export const ALLOW_LOOPBACK_REDIRECTS = env("MCP_ALLOW_LOOPBACK_REDIRECTS", "true") !== "false";

export const ACCESS_TOKEN_TTL = 60 * 60;            // 1 hour
export const REFRESH_TOKEN_TTL = 30 * 24 * 60 * 60; // 30 days
export const CODE_TTL = 120;                        // 2 minutes
export const LOGIN_STATE_TTL = 10 * 60;             // 10 minutes at Microsoft's sign-in page

export function missingConfig(): string[] {
  const required: Record<string, string> = {
    SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
    ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_CLIENT_SECRET,
    MCP_SIGNING_SECRET: SIGNING_SECRET,
  };
  const missing = Object.entries(required).filter(([, v]) => !v).map(([k]) => k);
  if (SIGNING_SECRET && SIGNING_SECRET.length < 32) missing.push("MCP_SIGNING_SECRET (must be 32+ characters)");
  return missing;
}
