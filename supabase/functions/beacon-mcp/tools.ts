// Read-only Beacon tools. Each tool names the access-tree keys it needs
// (frontend/src/access.js); a user who cannot see that page in Beacon cannot
// call the tool, and it is not listed for them.

import { type Access, type BeaconUser, db, displayName, isAdmin, likeLiteral } from "./beacon.ts";

export interface Ctx { user: BeaconUser; access: Access }

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  allowed: (ctx: Ctx) => boolean;
  run: (ctx: Ctx, args: Record<string, unknown>) => Promise<unknown>;
}

export class ToolError extends Error {}

// --------------------------------------------------------------------------
// helpers
// --------------------------------------------------------------------------

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const int = (v: unknown, def: number, min: number, max: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : def;
};
const isoDate = (v: unknown, name: string) => {
  const s = str(v);
  if (s === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new ToolError(`${name} must be a date like 2026-11-30.`);
  return s;
};
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10);
};
const ilike = (q: string) => `%${likeLiteral(q)}%`;
/** PostgREST `or=` needs commas/parens in values quoted; inside quotes `\` and `"` are escaped. */
const orIlike = (cols: string[], q: string) =>
  cols.map((c) => `${c}.ilike."${ilike(q).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",");

async function q<T = Record<string, unknown>>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}

async function companyNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map();
  const rows = await q<{ id: string; name: string }>(db().from("companies").select("id,name").in("id", uniq));
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function userNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map();
  const rows = await q<BeaconUser>(db().from("users")
    .select("id,first_name,last_name,display_name,email").in("id", uniq));
  return new Map(rows.map((r) => [r.id, displayName(r)]));
}

const PROJECT_STATUS_KEY: Record<string, string> = {
  potential: "page.potential",
  awaiting: "tab.awaiting",
  awarded: "tab.awarded",
  closed_out: "tab.closed",
};
const allowedStatuses = (ctx: Ctx) =>
  Object.entries(PROJECT_STATUS_KEY).filter(([, k]) => ctx.access.can(k)).map(([s]) => s);

const PROJECT_LIST_COLUMNS =
  "id,status,year,project_number,project_name,client_id,prime_company_id,role,total_contract_amount," +
  "msmm_amount,probability,next_action_date,next_action_note,date_submitted,anticipated_result_date," +
  "contract_expiry_date,date_closed,updated_at";

// --------------------------------------------------------------------------
// tools
// --------------------------------------------------------------------------

export const TOOLS: Tool[] = [
  {
    name: "whoami",
    title: "Who am I in Beacon",
    description: "Shows which Beacon user this connection is signed in as, their role, and which Beacon areas they can read.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    allowed: () => true,
    run: async (ctx) => ({
      name: displayName(ctx.user),
      email: ctx.user.email,
      role: ctx.user.role,
      department: ctx.user.department,
      access_mode: ctx.access.mode,
      tools: TOOLS.filter((t) => t.allowed(ctx)).map((t) => t.name),
    }),
  },

  {
    name: "search_projects",
    title: "Search projects",
    description:
      "Search Beacon's project pipeline (Potential, Proposals/awaiting, Awarded, Closed Out) by name, number or contract number. " +
      "Returns client and prime names, amounts, probability, next action and key dates. Use get_project for one project's full detail.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text to match in project name, project number or contract numbers." },
        status: { type: "string", enum: ["potential", "awaiting", "awarded", "closed_out"], description: "Pipeline stage. awaiting = Proposals." },
        year: { type: "integer", description: "Pipeline year." },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
    allowed: (ctx) => allowedStatuses(ctx).length > 0,
    run: async (ctx, a) => {
      const statuses = allowedStatuses(ctx);
      const status = str(a.status);
      if (status && !statuses.includes(status)) throw new ToolError(`You don't have access to ${status} projects in Beacon.`);
      let qb = db().from("projects").select(PROJECT_LIST_COLUMNS).is("deleted_at", null)
        .in("status", status ? [status] : statuses);
      const text = str(a.query);
      if (text) qb = qb.or(orIlike(["project_name", "project_number", "client_contract_number", "msmm_contract_number"], text));
      if (a.year !== undefined) qb = qb.eq("year", int(a.year, 0, 1900, 3000));
      const rows = await q<Record<string, string>>(qb.order("updated_at", { ascending: false }).limit(int(a.limit, 50, 1, 200)));
      const names = await companyNames(rows.flatMap((r) => [r.client_id, r.prime_company_id]));
      return {
        count: rows.length,
        projects: rows.map(({ client_id, prime_company_id, ...r }) => ({
          ...r, client: names.get(client_id) ?? null, prime: names.get(prime_company_id) ?? null,
        })),
      };
    },
  },

  {
    name: "get_project",
    title: "Get project detail",
    description:
      "Full detail for one Beacon project by id or project number: contract info, client and prime, project managers, " +
      "subconsultants with amounts, and (if you can see Invoices) the anticipated-invoice rows for the project.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: { type: "string", description: "Beacon project id (uuid)." },
        project_number: { type: "string", description: "Project number, e.g. 2024-015." },
      },
      additionalProperties: false,
    },
    allowed: (ctx) => allowedStatuses(ctx).length > 0,
    run: async (ctx, a) => {
      const id = str(a.project_id), num = str(a.project_number);
      if (!id && !num) throw new ToolError("Give project_id or project_number.");
      let qb = db().from("projects").select("*").is("deleted_at", null).in("status", allowedStatuses(ctx));
      qb = id ? qb.eq("id", id) : qb.ilike("project_number", likeLiteral(num!));
      const rows = await q<Record<string, unknown>>(qb.order("year", { ascending: false }).limit(5));
      if (!rows.length) throw new ToolError("No project you can see matches that.");
      const p = rows[0];
      const pid = p.id as string;
      const [pms, subs, links] = await Promise.all([
        q<{ user_id: string }>(db().from("project_pms").select("user_id").eq("project_id", pid)),
        q<{ company_id: string; discipline: string; amount: number; ord: number }>(
          db().from("project_subs").select("company_id,discipline,amount,ord").eq("project_id", pid).order("ord")),
        q<{ project_number: string }>(db().from("project_invoice_links").select("project_number").eq("project_id", pid)),
      ]);
      const names = await companyNames([p.client_id as string, p.prime_company_id as string, p.prime_client_id as string, ...subs.map((s) => s.company_id)]);
      const pmNames = await userNames(pms.map((x) => x.user_id));

      let invoices: unknown[] | undefined;
      if (ctx.access.can("tab.invoice")) {
        const numbers = [...new Set([p.project_number, ...links.map((l) => l.project_number)].filter(Boolean) as string[])];
        const byNumber = numbers.length
          ? await q(db().from("anticipated_invoice").select("*").in("project_number", numbers).order("year", { ascending: false }).limit(20))
          : [];
        const bySource = await q(db().from("anticipated_invoice").select("*").eq("source_project_id", pid).limit(20));
        const seen = new Set<string>();
        invoices = [...byNumber, ...bySource].filter((r) => {
          const k = (r as { id: string }).id; if (seen.has(k)) return false; seen.add(k); return true;
        });
      }
      return {
        ...p,
        client: names.get(p.client_id as string) ?? null,
        prime: names.get(p.prime_company_id as string) ?? null,
        project_managers: pms.map((x) => pmNames.get(x.user_id) ?? x.user_id),
        subconsultants: subs.map((s) => ({ company: names.get(s.company_id) ?? null, discipline: s.discipline, amount: s.amount })),
        linked_invoice_numbers: links.map((l) => l.project_number),
        ...(invoices ? { anticipated_invoices: invoices } : {}),
        other_matches: rows.length > 1 ? rows.slice(1).map((r) => ({ id: r.id, year: r.year, status: r.status })) : undefined,
      };
    },
  },

  {
    name: "list_hot_leads",
    title: "List hot leads",
    description: "Beacon Hot Leads: meetings and prospects with client, prime, status, rating, anticipated amount and attendees.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text to match in the lead title or notes." },
        since: { type: "string", description: "Only leads on or after this date (YYYY-MM-DD)." },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
    allowed: (ctx) => ctx.access.can("tab.hotleads"),
    run: async (_ctx, a) => {
      let qb = db().from("leads")
        .select("id,title,date_time,status,type,stars,anticipated_amount,client_id,prime_company_id,notes,updated_at")
        .is("deleted_at", null);
      const text = str(a.query);
      if (text) qb = qb.or(orIlike(["title", "notes"], text));
      const since = isoDate(a.since, "since");
      if (since) qb = qb.gte("date_time", since);
      const rows = await q<Record<string, string>>(qb.order("date_time", { ascending: false, nullsFirst: false }).limit(int(a.limit, 50, 1, 200)));
      const att = rows.length
        ? await q<{ lead_id: string; user_id: string }>(db().from("lead_attendees").select("lead_id,user_id").in("lead_id", rows.map((r) => r.id)))
        : [];
      const [names, people] = await Promise.all([
        companyNames(rows.flatMap((r) => [r.client_id, r.prime_company_id])),
        userNames(att.map((x) => x.user_id)),
      ]);
      return {
        count: rows.length,
        leads: rows.map(({ client_id, prime_company_id, ...r }) => ({
          ...r,
          client: names.get(client_id) ?? null,
          prime: names.get(prime_company_id) ?? null,
          attendees: att.filter((x) => x.lead_id === r.id).map((x) => people.get(x.user_id) ?? x.user_id),
        })),
      };
    },
  },

  {
    name: "list_open_bids",
    title: "List open bids",
    description: "Beacon Open Bids (RFQs/RFPs): number, client, service, due date, link, approval status and anticipated amount.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text to match in the RFQ/RFP number or notes." },
        approval_status: { type: "string", enum: ["pending", "approved", "rejected"] },
        due_after: { type: "string", description: "Only bids due on or after this date (YYYY-MM-DD)." },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
    allowed: (ctx) => ctx.access.can("tab.openbids"),
    run: async (_ctx, a) => {
      let qb = db().from("open_bids")
        .select("id,rfq_rfp_number,client_id,service_description,due_at,web_link,notes,approval_status,approved_at,anticipated_amount,moved_to_project_id,updated_at")
        .is("deleted_at", null);
      const text = str(a.query);
      if (text) qb = qb.or(orIlike(["rfq_rfp_number", "notes"], text));
      const st = str(a.approval_status);
      if (st) qb = qb.eq("approval_status", st);
      const due = isoDate(a.due_after, "due_after");
      if (due) qb = qb.gte("due_at", due);
      const rows = await q<Record<string, string>>(qb.order("due_at", { ascending: true, nullsFirst: false }).limit(int(a.limit, 50, 1, 200)));
      const names = await companyNames(rows.map((r) => r.client_id));
      return { count: rows.length, bids: rows.map(({ client_id, ...r }) => ({ ...r, client: names.get(client_id) ?? null })) };
    },
  },

  {
    name: "list_invoices",
    title: "List anticipated invoices",
    description:
      "Beacon's invoice tracker (anticipated invoices) for a year: contract amount, type, remaining to bill at year start, " +
      "monthly amounts, billing state and notes. Filter by project name or number.",
    inputSchema: {
      type: "object",
      properties: {
        year: { type: "integer", description: "Invoice year. Defaults to the current year." },
        query: { type: "string", description: "Text to match in project name or number." },
        type: { type: "string", enum: ["ENG", "PM", "MHZ", "MHZ PM"] },
        limit: { type: "integer", minimum: 1, maximum: 300, default: 100 },
      },
      additionalProperties: false,
    },
    allowed: (ctx) => ctx.access.can("tab.invoice"),
    run: async (_ctx, a) => {
      const year = int(a.year, new Date().getUTCFullYear(), 1900, 3000);
      let qb = db().from("anticipated_invoice").select("*").eq("year", year);
      const text = str(a.query);
      if (text) qb = qb.or(orIlike(["project_name", "project_number"], text));
      const t = str(a.type);
      if (t) qb = qb.eq("type", t);
      const rows = await q(qb.order("project_number").limit(int(a.limit, 100, 1, 300)));
      return { year, count: rows.length, invoices: rows };
    },
  },

  {
    name: "search_directory",
    title: "Search the company directory",
    description: "Search Beacon's company directory by company or contact name, email or phone. Returns companies with their contact people.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Company name, person name, email or phone." },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 25 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    allowed: (ctx) => ctx.access.can("page.directory"),
    run: async (_ctx, a) => {
      const text = str(a.query);
      if (!text) throw new ToolError("query is required.");
      const limit = int(a.limit, 25, 1, 100);
      const [byCompany, byContact] = await Promise.all([
        q<{ id: string }>(db().from("companies").select("id").or(orIlike(["name", "email", "phone", "contact_person"], text)).limit(limit)),
        q<{ company_id: string }>(db().from("contacts").select("company_id").or(orIlike(["name", "email", "phone", "title"], text)).limit(limit)),
      ]);
      const ids = [...new Set([...byCompany.map((c) => c.id), ...byContact.map((c) => c.company_id)].filter(Boolean))].slice(0, limit);
      if (!ids.length) return { count: 0, companies: [] };
      const [companies, contacts] = await Promise.all([
        q<Record<string, string>>(db().from("companies")
          .select("id,name,org_type,district,email,phone,address,website,notes,is_msmm").in("id", ids)),
        q<Record<string, string>>(db().from("contacts")
          .select("company_id,name,title,email,phone,is_primary,ord").in("company_id", ids).order("ord")),
      ]);
      return {
        count: companies.length,
        companies: companies.map((c) => ({
          ...c, contacts: contacts.filter((p) => p.company_id === c.id).map(({ company_id: _, ord: __, ...p }) => p),
        })),
      };
    },
  },

  {
    name: "list_events",
    title: "List events",
    description: "Beacon Events & Other (partner meetings, project events, board meetings, Outlook-synced events) in a date range, with attendees.",
    inputSchema: {
      type: "object",
      properties: {
        start: { type: "string", description: "First date (YYYY-MM-DD). Defaults to today." },
        end: { type: "string", description: "Last date (YYYY-MM-DD). Defaults to 30 days after start." },
        query: { type: "string", description: "Text to match in title or notes." },
        type: { type: "string", enum: ["Partner", "AI", "Project", "Meetings", "Event", "Board Meetings"] },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 100 },
      },
      additionalProperties: false,
    },
    allowed: (ctx) => ctx.access.can("page.events"),
    run: async (_ctx, a) => {
      const start = isoDate(a.start, "start") ?? today();
      const end = isoDate(a.end, "end") ?? addDays(start, 30);
      let qb = db().from("events")
        .select("id,event_date,event_datetime,outlook_end_datetime,status,type,title,notes,stars,source,outlook_web_link,outlook_is_cancelled")
        .gte("event_date", start).lte("event_date", end);
      const text = str(a.query);
      if (text) qb = qb.or(orIlike(["title", "notes"], text));
      const t = str(a.type);
      if (t) qb = qb.eq("type", t);
      const rows = await q<Record<string, string>>(qb.order("event_date").limit(int(a.limit, 100, 1, 200)));
      const att = rows.length
        ? await q<{ event_id: string; user_id: string }>(db().from("event_attendees").select("event_id,user_id").in("event_id", rows.map((r) => r.id)))
        : [];
      const people = await userNames(att.map((x) => x.user_id));
      return {
        start, end, count: rows.length,
        events: rows.map((r) => ({ ...r, attendees: att.filter((x) => x.event_id === r.id).map((x) => people.get(x.user_id) ?? x.user_id) })),
      };
    },
  },

  {
    name: "list_licenses",
    title: "List licenses and certifications",
    description: "Beacon's license & certification tracker: entity, state, type, number and expiration. Optionally only those expiring soon.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text to match in entity, state, license type or number." },
        expiring_within_days: { type: "integer", minimum: 0, maximum: 3650, description: "Only licenses expiring within this many days (includes already expired)." },
        limit: { type: "integer", minimum: 1, maximum: 300, default: 100 },
      },
      additionalProperties: false,
    },
    allowed: (ctx) => ctx.access.can("page.licenses"),
    run: async (_ctx, a) => {
      let qb = db().from("licenses").select("id,entity,state,lic_type,license_no,asce_m_no,first_issue_date,expiration_date,notes");
      const text = str(a.query);
      if (text) qb = qb.or(orIlike(["entity", "state", "lic_type", "license_no"], text));
      if (a.expiring_within_days !== undefined) qb = qb.lte("expiration_date", addDays(today(), int(a.expiring_within_days, 60, 0, 3650)));
      const rows = await q(qb.order("expiration_date", { ascending: true, nullsFirst: false }).limit(int(a.limit, 100, 1, 300)));
      return { count: rows.length, licenses: rows };
    },
  },

  {
    name: "list_sales_opportunities",
    title: "List sales opportunities",
    description: "Beacon Sales pipeline opportunities: stage, owner, client, value, probability, expected close, next action and outcome.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text to match in title or summary." },
        stage: { type: "string", description: "Exact stage name as shown in Beacon." },
        include_archived: { type: "boolean", default: false },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
    allowed: (ctx) => ctx.access.can("page.marketing"),
    run: async (_ctx, a) => {
      let qb = db().from("marketing_opportunities").select(
        "id,title,stage,stage_entered_at,client_id,owner_id,estimated_value,currency,probability,expected_close_date," +
          "product_tags,summary,next_action,next_action_due_at,last_activity_at,outcome,signed_at,final_contract_value,loss_reason,archived_at,updated_at",
      );
      if (!a.include_archived) qb = qb.is("archived_at", null);
      const text = str(a.query);
      if (text) qb = qb.or(orIlike(["title", "summary"], text));
      const stage = str(a.stage);
      if (stage) qb = qb.eq("stage", stage);
      const rows = await q<Record<string, string>>(qb.order("updated_at", { ascending: false }).limit(int(a.limit, 50, 1, 200)));
      const [names, people] = await Promise.all([companyNames(rows.map((r) => r.client_id)), userNames(rows.map((r) => r.owner_id))]);
      return {
        count: rows.length,
        opportunities: rows.map(({ client_id, owner_id, ...r }) => ({
          ...r, client: names.get(client_id) ?? null, owner: people.get(owner_id) ?? null,
        })),
      };
    },
  },

  {
    name: "my_time_and_leave",
    title: "My time and leave",
    description:
      "Your own Beacon timesheet days (work, lunch, meeting, travel minutes, first in / last out, approval status), " +
      "leave balances and leave requests for a date range. Admins may pass another user's email.",
    inputSchema: {
      type: "object",
      properties: {
        start: { type: "string", description: "First date (YYYY-MM-DD). Defaults to 14 days ago." },
        end: { type: "string", description: "Last date (YYYY-MM-DD). Defaults to today." },
        user_email: { type: "string", description: "Admins only: whose time to show." },
      },
      additionalProperties: false,
    },
    allowed: () => true,
    run: async (ctx, a) => {
      let who: BeaconUser = ctx.user;
      const other = str(a.user_email);
      if (other && other.toLowerCase() !== (ctx.user.email ?? "").toLowerCase()) {
        if (!isAdmin(ctx.user)) throw new ToolError("Only Beacon admins can look at someone else's time.");
        const rows = await q<BeaconUser>(db().from("users")
          .select("id,email,first_name,last_name,display_name,short_name,department,role,is_enabled")
          .ilike("email", likeLiteral(other)).limit(1));
        if (!rows.length) throw new ToolError(`No Beacon user with email ${other}.`);
        who = rows[0];
      }
      const end = isoDate(a.end, "end") ?? today();
      const start = isoDate(a.start, "start") ?? addDays(end, -14);
      const [days, balance, requests] = await Promise.all([
        q(db().from("timesheet_days")
          .select("date,minutes_work,minutes_lunch,minutes_break,minutes_meeting,minutes_travel,minutes_untagged,minutes_off,first_in,last_out,approval_status,notes")
          .eq("user_id", who.id).gte("date", start).lte("date", end).order("date")),
        q(db().from("leave_balances")
          .select("vacation_balance,vacation_used,sick_balance,sick_used,as_of_date,accrues").eq("user_id", who.id)),
        q(db().from("leave_requests")
          .select("leave_type,date_start,date_end,total_hours,status,reason,review_note,requested_at")
          .eq("user_id", who.id).gte("date_end", start).order("date_start", { ascending: false }).limit(50)),
      ]);
      return { user: displayName(who), start, end, timesheet_days: days, leave_balance: balance[0] ?? null, leave_requests: requests };
    },
  },
];

export const READ_ONLY_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
