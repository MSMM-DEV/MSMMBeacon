import assert from "node:assert/strict";
import test from "node:test";

import { buildInvoiceGridSheets, buildInvoiceGridWorkbookObject, invoiceSubsDataWindow } from "../src/utils/mark-xlsx.js";
import { manishMonthDescsBetween } from "../src/utils/manish-xlsx.js";

const rows = [
  {
    role: "Prime", sourceId: "p1", projectNumber: "202401", name: "Pump Station", type: "ENG",
    amount: 10000, // Total CV — drives the Contract / Total Billed / Total Remaining columns
    byYear: {
      2025: { values: [1000, 500, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], msmmValues: [], primePaid: [true], primeFiles: [] },
      // Mar 2026 has a prime attachment → counts as billed (≥ actualsMinYear).
      2026: { values: [0, 0, 3000, 0, 0, 0, 0, 0, 0, 0, 0, 0], msmmValues: [], primePaid: [], primeFiles: [[], [], [{ id: "pf" }]] },
    },
  },
  {
    role: "Prime", sourceId: "p2", projectNumber: "202402", name: "No Data Project", type: "ENG",
    byYear: { 2025: { values: Array(12).fill(0) } },
  },
];

const subInvoices = new Map([
  ["p1", [{
    kind: "sub", companyName: "Delta Survey", contractAmount: 5000,
    byYear: {
      2025: { amounts: [300, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], paid: [], files: [] },
      2026: { amounts: [0, 0, 1000, 0, 0, 0, 0, 0, 0, 0, 0, 0], paid: [], files: [] },
    },
  }]],
]);

test("grid variant: one sheet per year, project total per month, zero-data projects skipped", () => {
  const { sheets, includedCount } = buildInvoiceGridSheets({
    variant: "grid", baseRows: rows, allRows: rows, subInvoices,
    monthDescs: manishMonthDescsBetween(2025, 0, 2026, 11),
  });
  assert.deepEqual(sheets.map(s => s.name), ["2025", "2026"]);
  const s25 = sheets[0];
  assert.equal(s25.rows.length, 1);                 // p2 (all-zero) is skipped
  assert.equal(s25.rows[0].proj, "202401");
  assert.equal(s25.rows[0].cells[0].value, 1000);   // Jan 2025 project total
  assert.equal(s25.rows[0].cells[1].value, 500);    // Feb 2025
  assert.equal(s25.rows[0].total, 1500);
  assert.equal(includedCount, 1);
});

test("subs variant: total row + sub + MSMM lines reconcile to the project total", () => {
  const { sheets } = buildInvoiceGridSheets({
    variant: "subs", baseRows: rows, allRows: rows, subInvoices,
    monthDescs: manishMonthDescsBetween(2025, 0, 2025, 11),
  });
  const s = sheets[0];
  const proj = s.rows.find(r => r.level === 0);
  const sub = s.rows.find(r => r.name.startsWith("Sub · Delta"));
  const msmm = s.rows.find(r => r.name === "MSMM");
  assert.ok(proj && sub && msmm);
  assert.equal(proj.total, 1500);
  assert.equal(sub.cells[0].value, 300);            // Jan sub
  assert.equal(msmm.cells[0].value, 700);           // Jan MSMM = total 1000 − sub 300
  assert.equal(msmm.cells[1].value, 500);           // Feb MSMM = 500 − 0
  assert.equal(sub.total + msmm.total, proj.total); // constituents reconcile
});

test("msmm variant (Print for Randy): one row per project, MSMM portion per month", () => {
  const { sheets, includedCount } = buildInvoiceGridSheets({
    variant: "msmm", baseRows: rows, allRows: rows, subInvoices,
    monthDescs: manishMonthDescsBetween(2025, 0, 2026, 11),
  });
  assert.deepEqual(sheets.map(s => s.name), ["2025", "2026"]);
  const s25 = sheets[0];
  assert.equal(s25.rows.length, 1);                 // p2 (no data) is skipped
  assert.equal(s25.rows[0].proj, "202401");
  assert.equal(s25.rows[0].cells[0].value, 700);    // Jan MSMM = total 1000 − sub 300
  assert.equal(s25.rows[0].cells[1].value, 500);    // Feb MSMM = 500 − 0
  assert.equal(s25.rows[0].total, 1200);            // Σ MSMM months, not project total
  const s26 = sheets[1];
  assert.equal(s26.rows[0].cells[2].value, 2000);   // Mar 2026 MSMM = 3000 − 1000
  assert.equal(includedCount, 1);
  // Whole-project summary columns (same on every year sheet).
  assert.ok(s25.hasSummary);
  assert.equal(s25.rows[0].contract, 5000);         // MSMM contract = CV 10000 − sub 5000
  assert.equal(s25.rows[0].billed, 2000);           // Mar 2026 attached → MSMM 3000 − 1000
  assert.equal(s25.rows[0].remaining, 3000);
});

test("subs variant carries Contract / Total Billed / Total Remaining per line", () => {
  const { sheets } = buildInvoiceGridSheets({
    variant: "subs", baseRows: rows, allRows: rows, subInvoices,
    monthDescs: manishMonthDescsBetween(2026, 0, 2026, 11),
  });
  const s = sheets[0];
  assert.ok(s.hasSummary);
  const proj = s.rows.find(r => r.level === 0);
  const sub = s.rows.find(r => r.name.startsWith("Sub · Delta"));
  const msmm = s.rows.find(r => r.name === "MSMM");
  // Project scope: rollforward defaults to the full contract, so Total Billed
  // collapses to the attached Actuals (Mar 2026 total = 3000).
  assert.equal(proj.contract, 10000);
  assert.equal(proj.billed, 3000);
  assert.equal(proj.remaining, 7000);
  // Sub scope: no attachments on the sub's own cells → nothing billed yet.
  assert.equal(sub.contract, 5000);
  assert.equal(sub.billed, 0);
  assert.equal(sub.remaining, 5000);
  // MSMM scope: Mar 2026 prime attachment → MSMM portion 2000 billed.
  assert.equal(msmm.contract, 5000);
  assert.equal(msmm.billed, 2000);
  assert.equal(msmm.remaining, 3000);
});

test("plain Mark grid variant is unchanged — no summary columns", () => {
  const { sheets } = buildInvoiceGridSheets({
    variant: "grid", baseRows: rows, allRows: rows, subInvoices,
    monthDescs: manishMonthDescsBetween(2025, 0, 2025, 11),
  });
  assert.equal(sheets[0].hasSummary, false);
  assert.equal(sheets[0].rows[0].contract, undefined);
});

test("custom range shows only the in-scope months for the year", () => {
  const { sheets } = buildInvoiceGridSheets({
    variant: "grid", baseRows: rows, allRows: rows, subInvoices,
    monthDescs: manishMonthDescsBetween(2026, 2, 2026, 3), // Mar–Apr 2026
  });
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].name, "2026");
  assert.deepEqual(sheets[0].monthCols.map(m => m.label), ["Mar 2026", "Apr 2026"]);
  assert.equal(sheets[0].rows[0].cells[0].value, 3000); // Mar 2026 total
});

test("subs variant on an MHZ row uses the linked ENG MSMM value + prime remainder", () => {
  const eng = {
    id: "eng-2024", sourceId: "px", projectNumber: "017", name: "Wulfert", type: "ENG", role: "Sub",
    byYear: { 2024: { values: Array(12).fill(0), msmmValues: [null, null, -29457.90, ...Array(9).fill(null)] } },
  };
  const mhz = {
    id: "mhz-2024", sourceId: "px", projectNumber: "017", mhzProjectNumber: "017", name: "Wulfert", type: "MHZ", role: "Prime",
    byYear: { 2024: { values: [0, 0, 67655.52, ...Array(9).fill(0)] } },
  };
  const subs = new Map([["px", [{
    kind: "sub", companyName: "Tetra Tech",
    byYear: { 2024: { amounts: [0, 0, 48556.71, ...Array(9).fill(0)] } },
  }]]]);
  const { sheets } = buildInvoiceGridSheets({
    variant: "subs", baseRows: [mhz], allRows: [eng, mhz], subInvoices: subs,
    monthDescs: [{ year: 2024, monthIdx: 2 }],
  });
  const s = sheets[0];
  const msmm = s.rows.find(r => r.name === "MSMM");
  assert.equal(msmm.cells[0].value, -29457.90);     // independent ENG-stored MSMM sub value
  const rem = s.rows.find(r => r.name === "MHZ (prime)");
  // remainder = total 67655.52 − sub 48556.71 − MSMM(−29457.90) = 48556.71
  assert.ok(Math.abs(rem.cells[0].value - 48556.71) < 0.01);
});

// WulfertBayou's independently stored MSMM amounts differ from the legacy
// reconciliation totals. A raw-total export puts June into May and understates
// October; the shared Tetra Tech/prime entries belong only to the JV view.
function wulfertPair(baseType = "ENG", hzType = "MHZ") {
  const base = {
    id: "eng", sourceId: "wulfert", projectNumber: "202419",
    name: "NPS-FWS-MHZJV-WulfertBayou", type: baseType, role: "Sub",
    amount: 987323.48, msmmAmount: 295632.97,
    remainingStart: 101486, totalRemainingStart: 375098.31,
    byYear: {
      2025: { values: [99999], msmmValues: [99999], primeFiles: [[{}]] },
      2026: {
        values: [0, 0, 24091.23, 0, 14171.31, 0, 18878.51, 0, 0, 8927.93, 8927.93, 8927.89],
        msmmValues: [0, 0, 24091.23, 0, 0, 14171.31, 18878.51, 0, 0, 38432.29, 8927.93, 8927.89],
        primeFiles: Array.from({ length: 12 }, (_, i) => [2, 5, 6, 9].includes(i) ? [{}] : []),
        primePaid: Array.from({ length: 12 }, (_, i) => [2, 5, 6, 9].includes(i)),
      },
    },
  };
  const hz = {
    id: "hz", sourceId: "wulfert", projectNumber: "202419",
    mhzProjectNumber: "017", mhzProjectName: "NPS_FWS-WulfertBayou",
    name: base.name, type: hzType, role: "Prime", amount: 1076542.07,
    totalRemainingStart: 375098.31,
    byYear: { 2026: {
      values: [0, 0, 87040.46, 0, 0, 51200.28, 41095.88, 0, 0, 174230.85, 8927.93, 8927.89],
      // Deliberately different from MSMM's paid/file status.
      primeFiles: Array.from({ length: 12 }, (_, i) => [2, 5, 6, 9, 10].includes(i) ? [{}] : []),
      primePaid: Array(12).fill(false),
    } },
  };
  const sub = {
    kind: "sub", companyId: "tetra", companyName: "Tetra Tech",
    contractAmount: 780909.1, remainingStart: 273612.21,
    byYear: { 2026: {
      amounts: [0, 0, 62949.24, 0, 0, 37028.97, 22217.37, 0, 0, 135798.56, 0, 0],
      files: Array.from({ length: 12 }, (_, i) => [2, 5, 6, 9].includes(i) ? [{}] : []),
    } },
  };
  return {
    base, hz, sub,
    options: {
      variant: "subs", baseRows: [base, hz], allRows: [base, hz],
      subInvoices: new Map([["wulfert", [sub, { kind: "prime", companyName: "MHZ", contractAmount: 283426.23 }]]]),
      monthDescs: manishMonthDescsBetween(2026, 0, 2026, 11),
    },
  };
}

const cents = value => Math.round(value * 100);

for (const [baseType, hzType] of [["ENG", "MHZ"], ["PM", "MHZ PM"]]) {
  test(`Mark-Subs ${baseType}: linked view exports only authoritative MSMM amounts`, () => {
    const { base, options } = wulfertPair(baseType, hzType);
    const { sheets } = buildInvoiceGridSheets({ ...options, baseRows: [base] });
    const exported = sheets[0].rows.filter(r => !r.spacer);
    assert.equal(exported.length, 1, "the base view must hide shared JV firms and duplicate MSMM lines");
    const row = exported[0];
    assert.equal(row.proj, "202419");
    assert.equal(row.contract, 295632.97);
    assert.equal(row.cells[4].value, 0);
    assert.equal(row.cells[5].value, 14171.31);
    assert.equal(row.cells[9].value, 38432.29);
    assert.equal(cents(row.total), 11342916);
    assert.equal(cents(row.billed), 28972031);
    assert.equal(cents(row.remaining), 591266);
  });

  test(`Mark-Subs ${hzType}: only rendered sub rows and the remainder reconcile to the JV total`, () => {
    const { hz, options } = wulfertPair(baseType, hzType);
    const sheet = buildInvoiceGridSheets({ ...options, baseRows: [hz] }).sheets[0];
    assert.deepEqual(sheet.rows.map(r => r.name), [
      "NPS_FWS-WulfertBayou", "MHZ (prime)", "Sub · Tetra Tech", "MSMM",
    ]);
    const [total, remainder, sub, msmm] = sheet.rows;
    assert.equal(total.proj, "017");
    assert.equal(total.contract, 1076542.07);
    assert.equal(cents(total.billed), 106393916);
    assert.equal(cents(remainder.contract), 0);
    assert.equal(cents(remainder.billed), 892782);
    assert.equal(cents(remainder.remaining), -892782);
    assert.equal(msmm.contract, 295632.97);
    assert.equal(cents(msmm.billed), 28972031);
    assert.equal(sub.contract, 780909.1);
    for (let m = 0; m < 12; m++) {
      assert.equal(cents(remainder.cells[m].value + sub.cells[m].value + msmm.cells[m].value), cents(total.cells[m].value));
    }
    for (const key of ["contract", "billed", "remaining", "total"]) {
      assert.equal(cents(remainder[key] + sub[key] + msmm[key]), cents(total[key]));
    }
    assert.equal(msmm.cells[5].fill.fgColor.argb, "FF92D050", "MSMM paid status comes from the base row");
    assert.equal(msmm.cells[10].fill.fgColor.argb, "FFFF0000", "the JV attachment must not mark MSMM submitted");
  });
}

test("Mark-Subs keeps zero-month MSMM and remainder lines with nonzero summaries", () => {
  const { base, hz, options } = wulfertPair();
  base.msmmAmount = 0;
  base.remainingStart = 0;
  base.byYear[2026].msmmValues.fill(0);
  hz.byYear[2026].values = [0, 0, 62949.24, 0, 0, 37028.97, 22217.37, 0, 0, 135798.56, 0, 0];
  const rows = buildInvoiceGridSheets({ ...options, baseRows: [hz] }).sheets[0].rows;
  assert.ok(rows.some(r => r.name === "MSMM"), "zero stored MSMM remains a real line");
  const remainder = rows.find(r => r.name === "MHZ (prime)");
  assert.ok(remainder, "summary-only remainder must not disappear");
  assert.equal(cents(remainder.contract), 29563297);
  assert.equal(remainder.total, 0);
});

test("Mark-Subs includes a base year with stored MSMM billing but zero raw totals", () => {
  const { base, options } = wulfertPair();
  base.byYear[2026].values.fill(0);
  const built = buildInvoiceGridSheets({ ...options, baseRows: [base] });
  assert.equal(built.includedCount, 1);
  assert.equal(cents(built.sheets[0].rows[0].total), 11342916);
});

test("Mark-Subs resolves number-only siblings within the same type pair", () => {
  const { base, hz, options } = wulfertPair("PM", "MHZ PM");
  hz.sourceId = "other-source";
  hz.projectNumber = " 202419 ";
  const wrongPair = { ...base, id: "wrong", type: "ENG", msmmAmount: 999999 };
  const sheet = buildInvoiceGridSheets({ ...options, baseRows: [hz], allRows: [wrongPair, base, hz] }).sheets[0];
  assert.equal(sheet.rows.find(r => r.name === "MSMM").contract, 295632.97);
  assert.equal(sheet.rows.find(r => r.name === "MSMM").cells[5].fill.fgColor.argb, "FF92D050");
});

test("Mark-Subs uses the legacy fallback for NULL MSMM but preserves negative stored values", () => {
  const { base, options } = wulfertPair();
  base.msmmAmount = null;
  base.byYear[2026].msmmValues[2] = null;
  base.byYear[2026].msmmValues[5] = -100;
  const row = buildInvoiceGridSheets({ ...options, baseRows: [base] }).sheets[0].rows[0];
  assert.equal(cents(row.contract), 20641438);
  assert.equal(cents(row.cells[2].value), -3885801);
  assert.equal(row.cells[5].value, -100);
});

test("Mark-Subs saved workbook retains WulfertBayou's corrected ENG amounts", async () => {
  const { base, options } = wulfertPair();
  const built = buildInvoiceGridSheets({ ...options, baseRows: [base] });
  const wb = await buildInvoiceGridWorkbookObject(built);
  const bytes = await wb.xlsx.writeBuffer();
  const ExcelJS = (await import("exceljs")).default;
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load(bytes);
  const sheet = reopened.getWorksheet("2026");
  assert.equal(sheet.getCell("D2").value, 295632.97);
  assert.equal(sheet.getCell("J2").value, 14171.31);
  assert.equal(sheet.getCell("N2").value, 38432.29);
  assert.equal(cents(sheet.getCell("R2").value), 28972031);
  assert.equal(cents(sheet.getCell("S2").value), 591266);
  assert.equal(sheet.rowCount, 2);
});

test("Mark-Subs respects bill-ahead promotion while using each firm's own payment metadata", () => {
  const { hz, options } = wulfertPair();
  const sheet = buildInvoiceGridSheets({ ...options, baseRows: [hz], isActualMonth: () => false }).sheets[0];
  const msmm = sheet.rows.find(r => r.name === "MSMM");
  assert.equal(msmm.cells[5].fill.fgColor.argb, "FF92D050");
  assert.equal(msmm.cells[10].fill.fgColor.argb, "FFFF0000");
  assert.equal(msmm.cells[11].fill, null, "an unbilled projection stays uncolored");
});

test("Mark-Subs does not duplicate MSMM when it is already a real JV sub", () => {
  const { hz, options } = wulfertPair();
  options.subInvoices.get("wulfert").push({
    kind: "sub", companyId: "msmm-company", companyName: "MSMM Engineering",
    contractAmount: 123, byYear: { 2026: { amounts: [12] } },
  });
  const rows = buildInvoiceGridSheets({ ...options, baseRows: [hz], msmmCompanyId: "msmm-company" }).sheets[0].rows;
  assert.equal(rows.filter(r => /MSMM/.test(r.name)).length, 1);
  assert.equal(rows.find(r => r.name === "Sub · MSMM Engineering").contract, 123);
});

test("Mark-Subs JV without a base sibling exports only real subs and its remainder", () => {
  const { hz, options } = wulfertPair();
  const rows = buildInvoiceGridSheets({ ...options, baseRows: [hz], allRows: [hz] }).sheets[0].rows;
  assert.deepEqual(rows.map(r => r.name), ["NPS_FWS-WulfertBayou", "MHZ (prime)", "Sub · Tetra Tech"]);
  assert.equal(cents(rows[1].contract), 29563297);
});

test("Mark-Subs includes JV breakdown activity even when the project total is zero", () => {
  const { hz, options } = wulfertPair();
  hz.byYear[2026].values.fill(0);
  const built = buildInvoiceGridSheets({ ...options, baseRows: [hz] });
  assert.equal(built.includedCount, 1);
  assert.equal(cents(built.sheets[0].rows.find(r => r.name === "MSMM").total), 11342916);
});

test("Mark-Subs linked summaries include amendments and exclude pre-2026 attachments", () => {
  const { base, hz, sub, options } = wulfertPair();
  base.amendmentsTotal = 10000;
  hz.amendmentsTotal = 10000;
  sub.amendments = [{ amount: 2000 }];
  const rows = buildInvoiceGridSheets({ ...options, baseRows: [base, hz] }).sheets[0].rows;
  assert.equal(rows.find(r => r.proj === "202419").contract, 295632.97, "linked MSMM is independently stored");
  assert.equal(rows.find(r => r.proj === "017").contract, 1086542.07);
  assert.equal(rows.find(r => r.name === "Sub · Tetra Tech").contract, 782909.1);
  assert.equal(cents(rows.find(r => r.name === "MSMM").billed), 28972031);
});

test("Mark-Subs full-range export follows authoritative MSMM months instead of stale totals", () => {
  const { base, options } = wulfertPair();
  delete base.byYear[2025];
  base.byYear[2026].values = [0, 0, 0, 0, 0, 1];
  base.byYear[2026].msmmValues = [10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 20];
  assert.deepEqual(invoiceSubsDataWindow({ ...options, baseRows: [base] }), {
    startYear: 2026, startMonth: 0, endYear: 2026, endMonth: 11,
  });
});

test("Mark-Subs full range includes synthetic MSMM billing in a year absent from the JV", () => {
  const { base, hz, options } = wulfertPair();
  base.byYear[2027] = { values: Array(12).fill(0), msmmValues: [30] };
  const window = invoiceSubsDataWindow({ ...options, baseRows: [hz] });
  assert.equal(window.startYear, 2025);
  assert.equal(window.endYear, 2027);
  assert.equal(window.endMonth, 0);
});

test("Mark-Subs linked base uses the Invoice page's NULL fallback in a missing invoice year", () => {
  const { base, sub, options } = wulfertPair();
  sub.byYear[2027] = { amounts: [250] };
  const scoped = { ...options, baseRows: [base] };
  const window = invoiceSubsDataWindow(scoped);
  assert.equal(window.endYear, 2027);
  const built = buildInvoiceGridSheets({ ...scoped, monthDescs: [{ year: 2027, monthIdx: 0 }] });
  assert.equal(built.includedCount, 1);
  assert.equal(built.sheets[0].rows[0].cells[0].value, -250);
  assert.equal(built.sheets[0].rows.filter(r => !r.spacer).length, 1);
  assert.equal(cents(built.sheets[0].rows[0].billed), 28972031, "fallback display must not create billed actuals");
});

test("Mark-Subs ordinary project reconciles a sub-only year with the displayed negative MSMM remainder", () => {
  const { base, sub, options } = wulfertPair();
  sub.byYear[2027] = { amounts: [40] };
  const rows = buildInvoiceGridSheets({ ...options, baseRows: [base], allRows: [base],
    monthDescs: [{ year: 2027, monthIdx: 0 }],
  }).sheets[0].rows;
  assert.equal(rows[0].total, 0);
  assert.equal(rows.find(r => r.name === "MSMM")?.total, -40);
  assert.equal(rows.find(r => r.name === "Sub · Tetra Tech").total, 40);
});
