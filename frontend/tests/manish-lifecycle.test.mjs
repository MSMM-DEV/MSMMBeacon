import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import React from "react";
import { create, act } from "react-test-renderer";
import { transform } from "esbuild";
import * as requests from "../src/manish/read.js";
import * as access from "../src/access.js";

const source = await readFile(new URL("../src/manish/use-workspace.js", import.meta.url), "utf8");
const compiled = await transform(source, { format: "cjs" });
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

async function setup() {
  let account = "A", authEvent, latest, pendingRead = null, profileOffline = false, readCount = 0;
  const listeners = new Map();
  const data = {
    supabase: { auth: { onAuthStateChange: callback => { authEvent = callback; return { data: { subscription: { unsubscribe() {} } } }; } } },
    getCurrentSession: async () => account ? { user: { id: account } } : null,
    fetchCurrentBeaconUser: async (options) => {
      if (profileOffline) { if (options?.strict) throw new Error("Network unavailable"); return null; }
      return { id: `beacon-${account}`, auth_user_id: account, role: "User" };
    },
    loadMyAccess: async () => ({ row: null, failed: false }),
    loadBeacon: async () => { readCount++; const id = account; return pendingRead ? pendingRead.promise : { invoices: [{ id }] }; },
    signIn: async () => ({ ok: true }),
    signOut: async () => ({ ok: false, error: new Error("Sign-out unavailable") }),
  };
  const module = { exports: {} };
  const window = { setTimeout: fn => { queueMicrotask(fn); return 1; }, setInterval: () => 1, clearInterval() {},
    addEventListener: (event, fn) => listeners.set(event, fn), removeEventListener: event => listeners.delete(event) };
  vm.runInNewContext(compiled.code, { module, exports: module.exports, window,
    document: { visibilityState: "visible", addEventListener() {}, removeEventListener() {} },
    require: name => name === "react" ? React : name.includes("access") ? access : name.includes("read.js") ? requests : data,
  });
  function Harness() { latest = module.exports.useInvoiceWorkspace(); return null; }
  let renderer;
  await act(async () => { renderer = create(React.createElement(Harness)); await tick(); });
  return { get state() { return latest; }, get reads() { return readCount; }, setOffline() { profileOffline = true; },
    holdRead() { pendingRead = deferred(); return pendingRead; }, releaseFutureReads() { pendingRead = null; },
    switchAccount(id) { account = id; authEvent("SIGNED_IN", { user: { id } }); },
    async close() { await act(async () => renderer.unmount()); },
  };
}

test("changing accounts clears the old sheet immediately and rejects the old account's late refresh", async () => {
  const app = await setup();
  assert.equal(app.state.data.invoices[0].id, "A");
  const held = app.holdRead();
  let oldRefresh;
  await act(async () => { oldRefresh = app.state.refresh(); await tick(); });
  app.releaseFutureReads();
  act(() => app.switchAccount("B"));
  assert.equal(app.state.data, null, "A's sheet is cleared in the auth callback, before B's reads");
  await act(async () => { await tick(); });
  assert.equal(app.state.data.invoices[0].id, "B");
  await act(async () => { held.resolve({ invoices: [{ id: "A-late" }] }); await oldRefresh; });
  assert.equal(app.state.data.invoices[0].id, "B");
  await app.close();
});

test("a failed sign-out remains explicit and cannot be undone by automatic refresh", async () => {
  const app = await setup();
  await act(async () => { await app.state.logout(); });
  assert.equal(app.state.data, null);
  assert.equal(app.state.phase, "signout-error");
  assert.match(app.state.error, /Sign-out unavailable/);
  const reads = app.reads;
  await act(async () => { await app.state.refresh(); });
  assert.equal(app.reads, reads, "automatic refresh is gated until explicit resume or a completed sign-out");
  assert.equal(app.state.data, null);
  await app.close();
});

test("a same-account profile network error preserves the last successful sheet as stale", async () => {
  const app = await setup();
  app.setOffline();
  await act(async () => { await app.state.refresh(); });
  assert.equal(app.state.phase, "ready");
  assert.equal(app.state.data.invoices[0].id, "A");
  assert.match(app.state.error, /Network unavailable/);
  await app.close();
});
