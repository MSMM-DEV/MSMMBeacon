import { useCallback, useEffect, useRef, useState } from "react";
import {
  supabase, getCurrentSession, fetchCurrentBeaconUser, loadMyAccess,
  loadBeacon, signIn, signOut,
} from "../data.js";
import { createAccess } from "../access.js";
import { createRequestEpoch } from "./read.js";

export function useInvoiceWorkspace() {
  const [state, setState] = useState({ phase: "loading", data: null, user: null, error: "", refreshing: false, refreshedAt: null });
  const epoch = useRef(createRequestEpoch());
  const busy = useRef(false);
  const mounted = useRef(false);
  const identity = useRef(undefined);
  const signoutGate = useRef(false);

  const clear = useCallback((phase = "anon") => {
    epoch.current.invalidate();
    busy.current = false;
    if (mounted.current) setState({ phase, data: null, user: null, error: "", refreshing: false, refreshedAt: null });
  }, []);

  const refresh = useCallback(async () => {
    if (busy.current || !mounted.current || signoutGate.current) return;
    busy.current = true;
    const ticket = epoch.current.next();
    let accountId;
    const current = () => mounted.current && epoch.current.current(ticket) &&
      (accountId === undefined || identity.current === accountId);
    setState(s => ({ ...s, refreshing: true, error: "" }));
    try {
      const session = await getCurrentSession();
      if (!current()) return;
      const nextId = session?.user?.id || null;
      if (identity.current === undefined) identity.current = nextId;
      else if (identity.current !== nextId) {
        identity.current = nextId;
        clear(nextId ? "loading" : "anon");
        if (nextId) window.setTimeout(refresh, 0);
        return;
      }
      accountId = nextId;
      if (!session) { clear(); return; }
      const user = await fetchCurrentBeaconUser({ strict: true });
      if (!current()) return;
      if (!user || user.is_enabled === false) { clear("denied"); return; }
      const access = await loadMyAccess(user.id).catch(() => ({ row: null, failed: true }));
      if (!current()) return;
      if (access.failed && user.role !== "Admin") throw new Error("Could not verify invoice access. Try again when connected.");
      if (!createAccess({ isAdmin: user.role === "Admin", config: access.row, failed: access.failed }).canTab("invoice")) {
        clear("denied"); return;
      }
      // Do not start invoice reads until interface access has been resolved.
      const data = await loadBeacon({ invoiceOnly: true });
      if (!current()) return;
      // Verify again at the commit boundary, even if a cross-tab auth event
      // has not yet reached this window's subscription.
      const finalSession = await getCurrentSession();
      if (!current()) return;
      if (finalSession?.user?.id !== accountId) {
        identity.current = finalSession?.user?.id || null;
        clear(identity.current ? "loading" : "anon");
        if (identity.current) window.setTimeout(refresh, 0);
        return;
      }
      setState({ phase: "ready", data, user, error: "", refreshing: false, refreshedAt: new Date() });
    } catch (error) {
      if (current()) setState(s => ({ ...s, phase: s.data ? "ready" : "error", refreshing: false, error: error.message || "Could not load invoices. Try again." }));
    } finally {
      // A previous user's late request cannot unlock a newer refresh.
      if (current()) busy.current = false;
    }
  }, [clear]);

  useEffect(() => {
    mounted.current = true;
    refresh();
    const onFocus = () => { if (document.visibilityState === "visible") refresh(); };
    const interval = window.setInterval(onFocus, 60_000);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const { data: auth } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        identity.current = null;
        signoutGate.current = false;
        clear();
      } else if (["INITIAL_SESSION", "SIGNED_IN", "TOKEN_REFRESHED", "USER_UPDATED"].includes(event)) {
        const nextId = session?.user?.id || null;
        if (nextId !== identity.current) {
          identity.current = nextId;
          signoutGate.current = false;
          clear(nextId ? "loading" : "anon");
        }
      }
      // Defer reads out of GoTrue's auth-event lock.
      if (["INITIAL_SESSION", "SIGNED_IN", "USER_UPDATED"].includes(event) && session?.user) window.setTimeout(refresh, 0);
    });
    return () => {
      mounted.current = false;
      epoch.current.invalidate();
      busy.current = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      auth?.subscription?.unsubscribe();
    };
  }, [clear, refresh]);

  const login = async (email, password) => {
    const result = await signIn(email, password);
    if (!result.ok) throw new Error(result.error?.message || "Could not sign in.");
    signoutGate.current = false;
    await refresh();
  };
  const logout = async () => {
    signoutGate.current = true;
    clear("signing-out");
    const ticket = epoch.current.next();
    try {
      const result = await signOut();
      if (!result.ok) throw new Error(result.error?.message || "Sign-out could not finish. Try again.");
      if (mounted.current && epoch.current.current(ticket)) {
        identity.current = null;
        signoutGate.current = false;
        clear();
      }
    } catch (error) {
      if (mounted.current && epoch.current.current(ticket)) setState(s => ({ ...s, phase: "signout-error", error: error.message || "Sign-out could not finish. Try again." }));
    }
  };
  const resume = () => { signoutGate.current = false; clear("loading"); refresh(); };

  return { ...state, refresh, login, logout, resume };
}
