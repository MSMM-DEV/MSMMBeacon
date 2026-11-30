// Supabase Edge Function · beacon-mcp
//
// A remote MCP server (Streamable HTTP, stateless JSON responses) that lets
// Claude read MSMM Beacon. People sign in with Microsoft Entra; the server
// matches them to an enabled beacon_v2.users row and applies the same page
// access the Beacon web app does. Read-only: no tool writes anything.
//
// Endpoints (all under https://<ref>.supabase.co/functions/v1/beacon-mcp):
//   POST /                                    MCP JSON-RPC (bearer token required)
//   GET  /.well-known/oauth-protected-resource
//   GET  /.well-known/oauth-authorization-server   (also /.well-known/openid-configuration)
//   POST /register   GET /authorize   GET /callback   POST /token
//
// Deploy:  supabase functions deploy beacon-mcp   (verify_jwt=false in config.toml)
// Secrets: ENTRA_TENANT_ID, ENTRA_CLIENT_ID, ENTRA_CLIENT_SECRET, MCP_SIGNING_SECRET
//          optional MCP_PUBLIC_URL, MCP_ALLOWED_REDIRECTS, MCP_ALLOW_LOOPBACK_REDIRECTS
// Setup guide: supabase/functions/beacon-mcp/README.md

import { handler } from "./handler.ts";

Deno.serve(handler);
