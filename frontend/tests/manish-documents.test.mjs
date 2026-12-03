import test from "node:test";
import assert from "node:assert/strict";
import { createInvoiceOpener } from "../src/manish/open-invoice.js";

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const newTab = () => ({ opener: "parent", closed: false, destinations: [], close() { this.closed = true; }, location: { replace() {} } });

test("closing or signing out cancels a pending invoice tab before its signed URL arrives", async () => {
  const signed = deferred(), tab = newTab();
  const navigations = [];
  tab.location.replace = url => navigations.push(url);
  const opener = createInvoiceOpener(() => signed.promise, () => tab);
  const request = opener.open("private-a.pdf");
  assert.equal(tab.opener, null);
  opener.invalidate();
  assert.equal(tab.closed, true);
  signed.resolve("https://storage.test/private-a.pdf?token=temporary");
  assert.equal((await request).cancelled, true);
  assert.deepEqual(navigations, []);
});

test("a successful user click gets a fresh URL for the exact file and opens its pre-created tab", async () => {
  const paths = [], destinations = [], tab = newTab();
  tab.location.replace = url => destinations.push(url);
  const opener = createInvoiceOpener(async path => { paths.push(path); return "https://storage.test/invoice.pdf?fresh=1"; }, () => tab);
  await opener.open("project/sub/jan.pdf");
  assert.deepEqual(paths, ["project/sub/jan.pdf"]);
  assert.deepEqual(destinations, ["https://storage.test/invoice.pdf?fresh=1"]);
  opener.invalidate();
  assert.equal(tab.closed, false, "an already-opened document remains the user's tab");
});

test("a blocked popup returns a current file link and a failed signing request closes the blank tab", async () => {
  const blocked = createInvoiceOpener(async () => "https://storage.test/invoice.pdf", () => null);
  assert.deepEqual(await blocked.open("invoice.pdf"), { url: "https://storage.test/invoice.pdf", blocked: true });
  const tab = newTab();
  const failed = createInvoiceOpener(async () => { throw new Error("Access denied"); }, () => tab);
  const result = await failed.open("invoice.pdf");
  assert.match(result.error, /Access denied/);
  assert.equal(tab.closed, true);
});
