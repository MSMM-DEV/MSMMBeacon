import test from "node:test";
import assert from "node:assert/strict";
import { buildInvoiceGridSheets } from "../src/utils/mark-xlsx.js";
import { buildManishView, invoiceDetail } from "../src/manish/model.js";

const projectFile = { id: "project-file", file_name: "Client invoice.pdf", file_path: "project/jan.pdf" };
const subFile = { id: "sub-file", file_name: "Survey invoice.pdf", file_path: "survey/jan.pdf" };
const baseFile = { id: "base-file", file_name: "MSMM invoice.pdf", file_path: "msmm/jan.pdf" };
const ordinary = { id: "ordinary", sourceId: "p1", type: "ENG", role: "Prime", projectNumber: "2", name: "Bridge",
  amount: 10000, totalRemainingStart: 10000,
  byYear: { 2026: { id: "ordinary-26", values: [1500, 1000], invoiceNumbers: ["CLIENT-1"], primePaid: [true], primeFiles: [[projectFile]] } } };
const subs = new Map([["p1", [{ companyId: "survey", kind: "sub", companyName: "Survey Co", contractAmount: 3000,
  byYear: { 2026: { amounts: [300, 200], paid: [false, true], paidAt: [null, "2026-03-03"], files: [[subFile]], subInvoiceIds: ["survey-jan", "survey-feb"] } } }]]]);
const months = [{ year: 2026, monthIdx: 0, label: "Jan 2026" }, { year: 2026, monthIdx: 1, label: "Feb 2026" }];
const build = (extra = {}) => buildManishView({ rows: [ordinary], subInvoices: subs, monthDescs: months, types: ["ENG"], ...extra });

test("the companion uses Mark-Subs month columns and project / firm rows with the export's exact summaries", () => {
  const view = build();
  assert.equal(view.sheets.length, 1);
  const sheet = view.sheets[0];
  assert.deepEqual(sheet.monthCols.map(c => c.label), ["Jan 2026", "Feb 2026"]);
  assert.deepEqual(sheet.rows.filter(r => !r.spacer).map(r => r.name), ["Bridge", "Sub · Survey Co", "MSMM"]);
  const total = sheet.rows[0];
  assert.equal(total.contract, 10000);
  assert.equal(total.total, 2500);
  assert.equal(total.billed, 1500);
  assert.equal(total.remaining, 8500);
  assert.equal(sheet.rows.find(r => r.name === "MSMM").cells[0].value, 1200);
});

test("each monthly firm cell opens its own invoice and paid evidence, including paid without a file", () => {
  const view = build(), row = view.sheets[0].rows.find(r => r.type === "Sub");
  const selection = { rowKey: row.key, year: 2026, monthIdx: 0 };
  const detail = invoiceDetail(view, selection);
  assert.equal(detail.partyName, "Survey Co");
  assert.equal(detail.amount, 300);
  assert.equal(detail.paid, false);
  assert.deepEqual(detail.files, [subFile]);
  const paid = invoiceDetail(view, { ...selection, monthIdx: 1 });
  assert.equal(paid.paid, true);
  assert.equal(paid.paidAt, "2026-03-03");
  assert.deepEqual(paid.files, []);
});

test("JV project, prime remainder, sub and synthetic MSMM retain independent invoice files", () => {
  const base = { ...ordinary, id: "base", sourceId: "jv", projectNumber: "10", msmmAmount: 2500,
    byYear: { 2026: { id: "base-26", values: [5000], msmmValues: [700], primePaid: [true], primeFiles: [[baseFile]], invoiceNumbers: ["MSMM-1"] } } };
  const hz = { ...base, id: "hz", type: "MHZ", amount: 10000,
    byYear: { 2026: { id: "hz-26", values: [2000], primePaid: [false], primeFiles: [[projectFile]], invoiceNumbers: ["JV-1"] } } };
  const jvSubs = new Map([["jv", [{ ...subs.get("p1")[0], byYear: { 2026: { amounts: [800], files: [[subFile]] } } }]]]);
  const view = build({ rows: [base, hz], subInvoices: jvSubs, types: ["MHZ"] });
  const lines = view.sheets[0].rows.filter(r => !r.spacer);
  assert.deepEqual(lines.map(r => r.cells[0].value), [2000, 500, 800, 700]);
  assert.deepEqual(lines[0].cells[0].files, [projectFile]);
  assert.deepEqual(lines[1].cells[0].files, [projectFile]);
  assert.deepEqual(lines[2].cells[0].files, [subFile]);
  assert.deepEqual(lines[3].cells[0].files, [baseFile]);
  assert.equal(lines[3].cells[0].invoiceNumber, "MSMM-1");
  assert.equal(lines[3].cells[0].paid, true);
  assert.equal(build({ rows: [base, hz], subInvoices: jvSubs, types: ["MHZ"], query: "MSMM-1" }).includedCount, 1);
});

test("a refresh that inserts a year or reorders firms keeps the selected calendar month and firm", () => {
  const before = build(), line = before.sheets[0].rows.find(r => r.type === "Sub");
  const reordered = new Map([["p1", [{ companyId: "other", companyName: "Other", byYear: { 2026: { amounts: [10] } } }, ...subs.get("p1")]]]);
  const after = build({ subInvoices: reordered, monthDescs: [{ year: 2025, monthIdx: 11 }, ...months] });
  const detail = invoiceDetail(after, { rowKey: line.key, year: 2026, monthIdx: 0 });
  assert.equal(detail.partyName, "Survey Co");
  assert.equal(detail.amount, 300);
  assert.deepEqual(detail.files, [subFile]);
  assert.equal(invoiceDetail(build({ subInvoices: new Map() }), { rowKey: line.key, year: 2026, monthIdx: 0 }), null);
});

test("contract amendments affect the companion's project and firm summaries", () => {
  const view = build({ amendments: [{ id: "pa", invoiceId: "ordinary-26", amount: 30 }, { id: "sa", projectId: "p1", companyId: "survey", kind: "sub", amount: 10 }] });
  assert.equal(view.sheets[0].rows[0].contract, 10030);
  assert.equal(view.sheets[0].rows.find(r => r.type === "Sub").contract, 3010);
  assert.equal(view.sheets[0].rows.find(r => r.type === "MSMM").contract, 7020);
});

test("bill-ahead colors follow Mark-Subs while each party retains its own payment state", () => {
  const view = build({ isActualMonth: () => false });
  assert.equal(view.sheets[0].rows[0].cells[0].status, "paid");
  assert.equal(view.sheets[0].rows.find(r => r.type === "Sub").cells[0].status, "submitted");
  assert.equal(view.sheets[0].rows[0].cells[1].status, "projection");
});

test("zero-amount records with invoice files stay viewable without changing the standard Mark export", () => {
  const zero = { ...ordinary, byYear: { 2026: { id: "zero", values: [0], primeFiles: [[projectFile]] } } };
  const oldExport = buildInvoiceGridSheets({ variant: "subs", baseRows: [zero], monthDescs: months });
  assert.equal(oldExport.sheets.length, 0);
  const view = build({ rows: [zero], subInvoices: new Map() });
  assert.deepEqual(view.sheets[0].rows[0].cells[0].files, [projectFile]);
});

test("conflicting source identities cannot supply a synthetic MSMM invoice or contract amendment", () => {
  const hz = { ...ordinary, id: "hz", sourceId: "separate-project", type: "MHZ", amount: 1000,
    byYear: { 2026: { id: "hz-26", values: [2000], primeFiles: [[projectFile]] } } };
  const view = build({ rows: [ordinary, hz], types: ["MHZ"], amendments: [{ id: "wrong", invoiceId: "ordinary-26", amount: 99 }] });
  assert.equal(view.sheets[0].rows[0].contract, 1000);
  assert.equal(view.sheets[0].rows.some(r => r.type === "MSMM"), false);
});

test("an archived sibling's contract amendments still apply to its active project", () => {
  const archived = { ...ordinary, id: "hz", type: "MHZ", billingState: "closed",
    byYear: { 2026: { id: "hz-26", values: [2000] } } };
  const view = build({ rows: [ordinary, archived], amendments: [{ id: "shared", invoiceId: "hz-26", amount: 500 }] });
  assert.equal(view.sheets[0].rows[0].contract, 10500);
  assert.equal(view.sheets[0].rows[0].cells[0].value, 1500);
});

test("exact project identity wins over an earlier reused number and ambiguous legacy siblings stay unlinked", () => {
  const base = { ...ordinary, msmmAmount: 2000, byYear: { 2026: { id: "base", msmmValues: [700], primeFiles: [[baseFile]] } } };
  const other = { ...base, id: "other", sourceId: "unrelated", byYear: { 2026: { msmmValues: [999], primeFiles: [[subFile]] } } };
  const hz = { ...ordinary, id: "hz", type: "MHZ" };
  const exact = build({ rows: [other, base, hz], types: ["MHZ"] });
  assert.deepEqual(exact.sheets[0].rows.find(r => r.type === "MSMM").cells[0].files, [baseFile]);
  const legacy = { ...hz, sourceId: null };
  assert.equal(build({ rows: [other, base, legacy], types: ["MHZ"] }).sheets[0].rows.some(r => r.type === "MSMM"), false);
  assert.deepEqual(build({ rows: [base, legacy], types: ["MHZ"] }).sheets[0].rows.find(r => r.type === "MSMM").cells[0].files, [baseFile]);
});

test("all dated data includes sub-only years and zero-amount invoice documents", async () => {
  const { manishPeriodMonths } = await import("../src/manish/model.js");
  const zero = { ...ordinary, byYear: { 2028: { id: "zero", values: [0], primeFiles: [[projectFile]] } } };
  const result = manishPeriodMonths({ mode: "all" }, [zero], { subInvoices: subs });
  assert.equal(result[0].label, "Jan 2026");
  assert.equal(result.at(-1).label, "Jan 2028");
});

test("a single source-less base cannot attach its invoice to two different JV projects", () => {
  const base = { ...ordinary, sourceId: null, msmmAmount: 1000,
    byYear: { 2026: { id: "legacy-base", msmmValues: [700], primeFiles: [[baseFile]] } } };
  const hz = { ...ordinary, id: "hz", type: "MHZ" };
  const otherHz = { ...hz, id: "other-hz", sourceId: "another-project" };
  const view = build({ rows: [base, hz, otherHz], types: ["MHZ"] });
  assert.equal(view.sheets[0].rows.some(r => r.type === "MSMM"), false);
});

test("a legacy number match cannot claim a base that already has an exact-source sibling with another number", () => {
  const base = { ...ordinary, msmmAmount: 1000, byYear: { 2026: { id: "base", msmmValues: [700], primeFiles: [[baseFile]] } } };
  const exactHz = { ...ordinary, id: "exact-hz", type: "MHZ", projectNumber: "old-number" };
  const legacyHz = { ...ordinary, id: "legacy-hz", type: "MHZ", sourceId: null };
  const view = build({ rows: [base, exactHz, legacyHz], types: ["MHZ"] });
  const msmm = view.sheets[0].rows.filter(r => r.type === "MSMM");
  assert.equal(msmm.length, 1);
  assert.equal(msmm[0].projectNumber, "old-number");
});
