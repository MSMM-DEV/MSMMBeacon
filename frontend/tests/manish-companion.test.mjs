import test from "node:test";
import assert from "node:assert/strict";
import { buildManishExportData, manishPaymentStatus } from "../src/utils/manish-xlsx.js";
import { buildManishView, manishPeriodMonths, invoiceDetail } from "../src/manish/model.js";

const primeFile = { id: "prime-file", file_name: "MSMM January.pdf", file_path: "project/prime/2026/jan.pdf" };
const subFile = { id: "sub-file", file_name: "Survey January.pdf", file_path: "project/sub/2026/jan.pdf" };
const wrongFile = { id: "wrong-file", file_path: "wrong.pdf" };
const base = {
  id: "eng-2026", sourceId: "project", type: "ENG", projectNumber: "10", name: "Bridge",
  billingState: "active",
  byYear: {
    2025: { id: "eng-2025", values: [900], primeFiles: [[wrongFile]], primePaid: [false] },
    2026: { id: "eng-2026", values: [5000], msmmValues: [2400], invoiceNumbers: ["INV-26-01"], primePaid: [true], primeFiles: [[primeFile]] },
  },
};
const hz = {
  ...base, id: "hz-2026", type: "MHZ", mhzProjectNumber: "H-10", mhzProjectName: "HZ bridge",
  byYear: { 2026: { id: "hz-2026", values: [9000], invoiceNumbers: ["WRONG"], primePaid: [false], primeFiles: [[wrongFile]] } },
};
const subInvoices = new Map([["project", [
  { kind: "sub", companyId: "survey", companyName: "Survey Co", byYear: { 2026: { amounts: [1000], paid: [true], paidAt: ["2026-02-03"], files: [[subFile]], subInvoiceIds: ["sub-jan"] } } },
  { kind: "prime", companyId: "prime", companyName: "Prime Co", byYear: { 2026: { amounts: [100000] } } },
]]]);
const monthDescs = [{ year: 2026, monthIdx: 0, label: "Jan 2026" }];
const build = (extra = {}) => buildManishExportData({ baseRows: [hz], allRows: [base, hz], subInvoices, monthDescs, ...extra });

test("MHZ invoice links use the same base year and month as the exported payment and amount", () => {
  const row = build().rows[0];
  assert.equal(row.projectNumber, "H-10");
  assert.equal(row.name, "HZ bridge");
  assert.equal(row.type, "MHZ");
  assert.equal(row.months[0].msmmAmount, 2400);
  assert.equal(row.months[0].invoiceNumber, "INV-26-01");
  assert.equal(row.months[0].invoiceId, "eng-2026");
  assert.deepEqual(row.months[0].primeFiles, [primeFile]);
  assert.equal(row.months[0].primePaid, true);
});

test("monthly sub details retain company, files, payment date and source id without including the prime", () => {
  const row = build().rows[0];
  assert.deepEqual(row.subNames, ["Survey Co", "", ""]);
  assert.equal(row.months[0].subs[0].companyId, "survey");
  assert.equal(row.months[0].subs[0].invoiceId, "sub-jan");
  assert.equal(row.months[0].subs[0].paidAt, "2026-02-03");
  assert.deepEqual(row.months[0].subs[0].files, [subFile]);
  assert.equal(row.months[0].subs[0].amount, 1000);
});

test("MHZ PM resolves files from PM even when ENG has the same project number", () => {
  const pmFile = { id: "pm-file", file_path: "pm.pdf" };
  const pm = { ...base, type: "PM", id: "pm", byYear: { 2026: { ...base.byYear[2026], id: "pm-year", msmmValues: [700], primeFiles: [[pmFile]] } } };
  const hzpm = { ...hz, type: "MHZ PM", id: "hzpm" };
  const data = build({ baseRows: [hzpm], allRows: [base, hz, pm, hzpm] });
  assert.equal(data.rows[0].months[0].msmmAmount, 700);
  assert.equal(data.rows[0].months[0].invoiceId, "pm-year");
  assert.deepEqual(data.rows[0].months[0].primeFiles, [pmFile]);
});

test("an exact perspective source wins over an earlier unrelated project with the same number", () => {
  const collision = { ...base, id: "other", sourceId: "another-project", byYear: { 2026: { id: "other", values: [9999], msmmValues: [9999], primeFiles: [[wrongFile]] } } };
  const row = build({ allRows: [collision, base, hz] }).rows[0];
  assert.equal(row.months[0].msmmAmount, 2400);
  assert.deepEqual(row.months[0].primeFiles, [primeFile]);
});

test("a missing base year does not substitute an HZ invoice into a zero base amount", () => {
  const futureHz = { ...hz, byYear: { 2027: { id: "hz-2027", values: [500], primeFiles: [[wrongFile]], primePaid: [true], invoiceNumbers: ["HZ-only"] } } };
  const row = build({ baseRows: [futureHz], allRows: [base, futureHz], monthDescs: [{ year: 2027, monthIdx: 0, label: "Jan 2027" }] }).rows[0];
  assert.equal(row.months[0].msmmAmount, 0);
  assert.deepEqual(row.months[0].primeFiles, []);
  assert.equal(row.months[0].primePaid, false);
  assert.equal(row.months[0].invoiceNumber, null);
});

test("ambiguous legacy number matches never select another project's private invoice", () => {
  const other = { ...base, id: "other", sourceId: "other-project" };
  const legacyHz = { ...hz, sourceId: null, byYear: { 2026: { id: "legacy", values: [600], primeFiles: [] } } };
  const data = build({ baseRows: [legacyHz], allRows: [base, other, legacyHz] });
  assert.deepEqual(data.rows[0].months[0].primeFiles, []);
});

test("open details stay with their calendar month and company when refresh inserts months or reorders subs", () => {
  const row = build().rows[0];
  const selection = { rowKey: row.key, year: 2026, monthIdx: 0, companyId: "survey", scope: "sub" };
  const jan = row.months[0];
  const refreshed = { rows: [{ ...row, subNames: ["Other sub", "Survey Co", ""], months: [
    { year: 2025, monthIdx: 11, subs: [] },
    { ...jan, subs: [{ companyId: "other", amount: 999, files: [wrongFile] }, jan.subs[0]] },
  ] }], monthTitles: ["DECEMBER 2025", "JANUARY 2026"] };
  const detail = invoiceDetail(refreshed, selection);
  assert.equal(detail.monthTitle, "JANUARY 2026");
  assert.equal(detail.partyName, "Survey Co");
  assert.deepEqual(detail.files, [subFile]);
  assert.equal(detail.amount, 1000);
  refreshed.rows[0].months[1].subs = [];
  assert.equal(invoiceDetail(refreshed, selection), null);
});

test("fileless paid records remain paid, attached invoices are submitted, and projections stay uncolored", () => {
  const cases = [
    [{ paid: true, hasFile: false, amount: 0, isActual: true }, "paid"],
    [{ paid: false, hasFile: true, amount: 0, isActual: true }, "submitted"],
    [{ paid: false, hasFile: false, amount: -50, isActual: true }, "unpaid"],
    [{ paid: false, hasFile: false, amount: 0, isActual: true }, "empty"],
    [{ paid: false, hasFile: false, amount: null, isActual: true }, "empty"],
    [{ paid: true, hasFile: true, amount: 100, isActual: false }, "projection"],
  ];
  for (const [input, expected] of cases) assert.equal(manishPaymentStatus(input), expected);
});

test("the companion includes subless and source-less active projects with distinct mixed-type identities", () => {
  const pm = { ...base, id: "pm", type: "PM" };
  const sourceLess = { id: "manual", projectNumber: "2", name: "Manual", byYear: { 2026: { id: "manual", values: [300] } } };
  const closed = { ...base, id: "closed", projectNumber: "3", billingState: "closed" };
  const between = { ...base, id: "between", projectNumber: "4", billingState: "between" };
  const data = buildManishView({ rows: [base, pm, sourceLess, closed, between], subInvoices, monthDescs, types: ["ENG", "PM"] });
  assert.deepEqual(data.rows.map(r => r.projectNumber), ["2", "10", "10"]);
  assert.equal(new Set(data.rows.map(r => r.key)).size, 3);
  assert.equal(data.rows[0].months[0].msmmAmount, 300);
  assert.equal(data.rows[0].subNames.length, 3);
  assert.equal(data.includedCount, 3);
});

test("invoice number search finds a linked base invoice even when only MHZ is shown", () => {
  const data = buildManishView({ rows: [base, hz], subInvoices, monthDescs, types: ["MHZ"], query: " inv-26-01 " });
  assert.equal(data.rows.length, 1);
  assert.equal(data.rows[0].type, "MHZ");
  assert.equal(data.rows[0].months[0].msmmAmount, 2400);
  assert.equal(buildManishView({ rows: [base, hz], subInvoices, monthDescs, types: ["MHZ"], query: "no-match" }).rows.length, 0);
});

test("custom and selected-year periods are inclusive and handle year boundaries", () => {
  assert.deepEqual(manishPeriodMonths({ mode: "custom", start: "2025-12", end: "2026-02" }, []).map(m => m.label), ["Dec 2025", "Jan 2026", "Feb 2026"]);
  const years = manishPeriodMonths({ mode: "years", years: [2026, 2025, 2026] }, []);
  assert.equal(years.length, 24);
  assert.equal(years[0].label, "Jan 2025");
  assert.equal(years[23].label, "Dec 2026");
  assert.throws(() => manishPeriodMonths({ mode: "custom", start: "2026-03", end: "2026-02" }, []), /end|range/i);
  assert.throws(() => manishPeriodMonths({ mode: "years", years: [] }, []), /year/i);
});

test("rolling periods use the existing window supplied by Beacon and all-data periods use the export's data range", () => {
  assert.deepEqual(manishPeriodMonths({ mode: "rolling", rollingMonths: monthDescs }, [base]), monthDescs);
  const all = manishPeriodMonths({ mode: "all" }, [base]);
  assert.equal(all[0].label, "Jan 2025");
  assert.equal(all.at(-1).label, "Jan 2026");
  assert.deepEqual(manishPeriodMonths({ mode: "all" }, []), []);
});
