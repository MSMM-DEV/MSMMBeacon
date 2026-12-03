import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transform } from "esbuild";
import * as exporter from "../src/utils/manish-xlsx.js";
import { buildManishView, invoiceDetail } from "../src/manish/model.js";

const source = await readFile(new URL("../src/manish/Sheet.jsx", import.meta.url), "utf8");
const compiled = await transform(source, { loader: "jsx", format: "cjs" });
const module = { exports: {} };
const formatMoney = value => Number(value).toLocaleString("en-US", { style: "currency", currency: "USD" });
vm.runInNewContext(compiled.code, { module, exports: module.exports, require: name => {
  if (name === "react") return React;
  if (name.includes("manish-xlsx")) return exporter;
  if (name.includes("data")) return { fmtMoney: formatMoney };
  if (name.includes("icons")) return { Icon: () => null };
  throw new Error(`Unexpected dependency ${name}`);
} });
const InvoiceSheet = module.exports.InvoiceSheet;
const file = { id: "pdf", file_name: "Invoice January.pdf", file_path: "jan.pdf" };
const project = { id: "project", sourceId: "1", type: "ENG", projectNumber: "10", name: "Bridge", amount: 10000,
  byYear: { 2026: { id: "project-26", values: [1500], primePaid: [true], primeFiles: [] } } };
const build = (extra = {}) => buildManishView({ rows: [project],
  subInvoices: new Map([["1", [{ companyId: "survey", companyName: "Survey Co", contractAmount: 3000,
    byYear: { 2026: { amounts: [300], files: [[file]] } } }]]]),
  monthDescs: [{ year: 2026, monthIdx: 0 }], ...extra });
const data = build();
const resolve = n => {
  if (!React.isValidElement(n)) return [];
  if (typeof n.type === "function") return resolve(n.type(n.props));
  return [n, ...React.Children.toArray(n.props.children).flatMap(resolve)];
};

test("the sheet preserves workbook columns, amounts and actual-month payment fills", () => {
  const html = renderToStaticMarkup(React.createElement(InvoiceSheet, { data, onOpen: () => {} }));
  for (const text of ["Project No.", "Project / Firm", "Type", "Contract", "Total Billed", "Remaining", "MSMM", "Sub · Survey Co", "Jan", "$1,500.00", "$1,200.00", "$300.00"]) assert.ok(html.includes(text), text);
  assert.ok(html.includes('data-status="paid"'));
  assert.ok(html.includes('data-status="submitted"'));
});

test("a fileless paid amount is a named keyboard action opening its exact month and party", () => {
  const calls = [];
  const tree = InvoiceSheet({ data, onOpen: (...args) => calls.push(args) });
  const button = resolve(tree).find(n => n.type === "button" && n.props["aria-label"]?.includes("MSMM") && n.props["aria-label"]?.includes("Paid"));
  assert.ok(button, "fileless paid amount has a button");
  button.props.onClick({ currentTarget: "button" });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0][0])), { rowKey: "ENG:1:msmm", year: 2026, monthIdx: 0 });
  const detail = invoiceDetail(data, calls[0][0]);
  assert.equal(detail.paid, true);
  assert.deepEqual(detail.files, []);
  assert.equal(detail.amount, 1200);
});

test("sub document actions resolve the sub invoice rather than the project-total invoice", () => {
  const calls = [];
  const tree = InvoiceSheet({ data, onOpen: selection => calls.push(selection) });
  const button = resolve(tree).find(n => n.type === "button" && n.props["aria-label"]?.includes("Survey Co"));
  button.props.onClick({ currentTarget: "button" });
  const detail = invoiceDetail(data, calls[0]);
  assert.equal(detail.partyName, "Survey Co");
  assert.equal(detail.isSub, true);
  assert.deepEqual(detail.files, [file]);
  assert.equal(detail.amount, 300);
});

test("future months remain uncolored while preserving recorded document access", () => {
  const future = build({ isActualMonth: () => false });
  const html = renderToStaticMarkup(React.createElement(InvoiceSheet, { data: future, onOpen: () => {} }));
  assert.ok(html.includes('data-status="projection"'));
  assert.ok(!html.includes('data-status="paid"'));
  assert.ok(!html.includes('data-status="submitted"'));
  assert.ok(html.includes("Survey Co"));
});

test("each year has a real repeating print header and an independently selected grid", () => {
  const multi = build({ rows: [{ ...project, byYear: { ...project.byYear, 2027: { values: [500] } } }],
    monthDescs: [{ year: 2026, monthIdx: 0 }, { year: 2027, monthIdx: 0 }] });
  const html = renderToStaticMarkup(React.createElement(InvoiceSheet, { data: multi, onOpen: () => {} }));
  assert.equal((html.match(/<thead>/g) || []).length, 2);
  assert.equal((html.match(/<table /g) || []).length, 2);
  assert.equal((html.match(/data-active="true"/g) || []).length, 1);
  assert.equal((html.match(/data-active="false"/g) || []).length, 1);
});
