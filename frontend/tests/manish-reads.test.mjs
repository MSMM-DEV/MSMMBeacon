import test from "node:test";
import assert from "node:assert/strict";
import { readInvoicePages, createRequestEpoch } from "../src/manish/read.js";

test("invoice reads fetch every page rather than silently dropping files at the API row limit", async () => {
  const ranges = [];
  const all = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const result = await readInvoicePages(() => ({ range: async (from, to) => {
    ranges.push([from, to]); return { data: all.slice(from, to + 1), error: null };
  } }), "prime_invoice_files", 2);
  assert.deepEqual(result, all);
  assert.deepEqual(ranges, [[0, 1], [2, 3], [4, 5]]);
});

test("an attachment failure rejects the snapshot instead of reporting earlier pages as missing invoices", async () => {
  await assert.rejects(readInvoicePages(() => ({ range: async (from) => from === 0
    ? { data: [{ id: "a" }, { id: "b" }], error: null }
    : { data: null, error: { message: "permission denied" } }
  }), "sub_invoice_files", 2), /sub_invoice_files: permission denied/);
});

test("request invalidation prevents a late invoice response from restoring data after sign-out", () => {
  const epoch = createRequestEpoch();
  const signedInLoad = epoch.next();
  assert.equal(epoch.current(signedInLoad), true);
  epoch.invalidate();
  assert.equal(epoch.current(signedInLoad), false);
  const nextUserLoad = epoch.next();
  assert.equal(epoch.current(nextUserLoad), true);
  assert.equal(epoch.current(signedInLoad), false);
});
