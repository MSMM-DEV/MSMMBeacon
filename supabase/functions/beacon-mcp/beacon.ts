// Beacon data access shared by the sign-in flow and the tools. Uses the
// service role (server-side only) and re-applies Beacon's own rules: only
// enabled beacon_v2.users may sign in, and every tool is gated by the same
// access tree the web app enforces (frontend/src/access.js).

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { createAccess, normalizeAccessConfig } from "../../../frontend/src/access.js";
import { SERVICE_ROLE_KEY, SUPABASE_URL } from "./config.ts";

let client: SupabaseClient<any, "beacon_v2", any> | null = null;
export function db(): SupabaseClient<any, "beacon_v2", any> {
  client ??= createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    db: { schema: "beacon_v2" },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

export interface BeaconUser {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  short_name: string | null;
  department: string | null;
  role: string | null;
  is_enabled: boolean;
}

const USER_COLUMNS = "id,email,first_name,last_name,display_name,short_name,department,role,is_enabled";

/** Escape LIKE wildcards so an address is matched literally (case-insensitive). */
export function likeLiteral(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The enabled Beacon user whose email matches one of the candidates, if exactly one does. */
export async function findUserByEmail(candidates: string[]): Promise<BeaconUser | null> {
  for (const raw of candidates) {
    const email = raw?.trim();
    if (!email || !email.includes("@")) continue;
    const { data, error } = await db().from("users").select(USER_COLUMNS)
      .ilike("email", likeLiteral(email)).limit(2);
    if (error) throw new Error(`users lookup failed: ${error.message}`);
    if (data?.length === 1) return data[0] as BeaconUser;
  }
  return null;
}

export async function loadUser(id: string): Promise<BeaconUser | null> {
  const { data, error } = await db().from("users").select(USER_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error(`users lookup failed: ${error.message}`);
  return (data as BeaconUser) ?? null;
}

export const isAdmin = (u: BeaconUser) => u.role === "Admin";

export interface Access {
  can(key: string): boolean;
  mode: string;
}

/** Same resolution as App.jsx: Admin → everything, no row → full, custom → grants. */
export async function loadAccess(u: BeaconUser): Promise<Access> {
  if (isAdmin(u)) return createAccess({ isAdmin: true, config: null });
  const { data, error } = await db().from("user_access").select("mode,grants,seen")
    .eq("user_id", u.id).maybeSingle();
  // Missing table (fresh project) behaves like the app: full access. Any other
  // failure fails closed to Time & Leave only.
  const tableMissing = error && /does not exist|42P01|PGRST205/i.test(`${error.code} ${error.message}`);
  if (error && !tableMissing) return createAccess({ isAdmin: false, config: null, failed: true });
  return createAccess({ isAdmin: false, config: normalizeAccessConfig(data ?? null) });
}

export const displayName = (u: BeaconUser) =>
  u.display_name || [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email || "Beacon user";
