# beacon-mcp — Beacon as a Claude connector

A remote [MCP](https://modelcontextprotocol.io) server, deployed as a Supabase Edge Function, that lets Claude **read** MSMM Beacon. People sign in with their **Microsoft (Entra) work account**; the server matches the account's email to an enabled `beacon_v2.users` row and applies that person's Beacon page access (`frontend/src/access.js`), so Claude sees what they would see in the app. Nothing can be created, changed or deleted.

## Tools

| Tool | Needs Beacon access to |
|---|---|
| `whoami` | — |
| `search_projects`, `get_project` | the matching pipeline tabs (Potential / Proposals / Awarded / Closed Out). `get_project` includes invoice rows only with **Invoices** |
| `list_hot_leads` | Leads & Bids → Hot Leads |
| `list_open_bids` | Leads & Bids → Open Bids |
| `list_invoices` | Invoice → Invoices |
| `search_directory` | Directory |
| `list_events` | Events & Other |
| `list_licenses` | Licenses |
| `list_sales_opportunities` | Sales |
| `my_time_and_leave` | — (own data; Admins may look up anyone) |

## How sign-in works

Claude registers itself and uses OAuth with PKCE. Entra can't take part in that directly, because it supports neither dynamic client registration nor resource indicators. So this function acts as the OAuth server Claude talks to, and it sends the person to Microsoft to sign in:

```
Claude ── /register, /authorize ──▶ beacon-mcp ── redirect ──▶ Microsoft sign-in (MSMM tenant only)
Claude ◀── code ── beacon-mcp /callback ◀── code ── Microsoft
Claude ── /token (PKCE) ──▶ access token (1 h) + refresh token (30 days)
```

Tokens are HMAC-signed by this function and nothing is stored. Every call and every refresh re-reads the Beacon user, so disabling someone in Beacon cuts off their access right away. Rotating `MCP_SIGNING_SECRET` signs everyone out.

## Setup

### 1. Register an app in Microsoft Entra

Entra admin center → **App registrations → New registration**:

- **Name:** `Beacon MCP`
- **Supported account types:** *Accounts in this organizational directory only* (single tenant)
- **Redirect URI:** platform **Web**, `https://<project-ref>.supabase.co/functions/v1/beacon-mcp/callback`

Then:

- **Certificates & secrets → New client secret.** Copy the *Value*. It's shown only once.
- **API permissions:** the default `User.Read` is enough (sign-in uses `openid profile email`). Grant admin consent if your tenant requires it.
- Note the **Application (client) ID** and the **Directory (tenant) ID** from Overview.
- Optional: under **Enterprise applications → Beacon MCP → Properties**, set **Assignment required = Yes** and assign the people or groups who should be able to connect.

### 2. Set the function secrets

```sh
supabase secrets set --project-ref <project-ref> \
  ENTRA_TENANT_ID=<directory-tenant-id> \
  ENTRA_CLIENT_ID=<application-client-id> \
  ENTRA_CLIENT_SECRET=<client-secret-value> \
  MCP_SIGNING_SECRET="$(openssl rand -base64 48)"
```

Optional:

- `MCP_PUBLIC_URL` sets the public address. It defaults to `$SUPABASE_URL/functions/v1/beacon-mcp`.
- `MCP_ALLOWED_REDIRECTS` is a comma-separated list. It defaults to Claude's two callback URLs.
- `MCP_ALLOW_LOOPBACK_REDIRECTS=false` blocks `http://localhost` callbacks (Claude Code, Claude Desktop, MCP Inspector).

### 3. Deploy

```sh
supabase functions deploy beacon-mcp --project-ref <project-ref>
```

`verify_jwt = false` is already set in `supabase/config.toml`, because the function checks its own tokens.

Check it:

```sh
curl https://<project-ref>.supabase.co/functions/v1/beacon-mcp/.well-known/oauth-protected-resource
```

### 4. Add it to Claude

In Claude, go to **Settings → Connectors → Add custom connector**:

- **Name:** `MSMM Beacon`
- **URL:** `https://<project-ref>.supabase.co/functions/v1/beacon-mcp`

Leave the OAuth client ID and secret empty, since Claude registers itself. Click **Connect**, sign in with your MSMM Microsoft account, and ask something like *"What awarded projects have a next action this week?"*

For Claude Code:

```sh
claude mcp add --transport http beacon https://<project-ref>.supabase.co/functions/v1/beacon-mcp
```

## Develop and test

```sh
cd supabase/functions/beacon-mcp
deno check index.ts
deno test -A flow_test.ts      # full OAuth + MCP flow against fake Supabase and Entra servers
```

### Run locally against real Beacon data

You don't need Docker or a Supabase local stack. Add `http://localhost:8000/callback` as a second **Web** redirect URI on the Entra app, then:

```sh
cp .env.example .env.local      # fill in; .env.local is gitignored
deno run -A --env-file=.env.local index.ts
claude mcp add --transport http beacon-local http://localhost:8000
```

In Claude Code, run `/mcp`, choose **beacon-local**, then **Authenticate**. Sign in with Microsoft and ask a Beacon question. Claude on the web can't reach `localhost`, so use Claude Code for local testing.

Files:

- `handler.ts` routes requests and handles MCP JSON-RPC.
- `oauth.ts` handles the OAuth server and Entra sign-in.
- `tools.ts` defines the tools.
- `beacon.ts` handles database access and the Beacon user and access lookup.
- `tokens.ts` signs and checks tokens.
- `config.ts` reads the environment.

To add a tool, add an entry to `TOOLS` in `tools.ts` with an `allowed` check against an access-tree key.
