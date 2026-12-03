// "Print for Mark" / "Print for Mark - Subs" — Excel (.xlsx) exporters.
//
// These are the Excel counterparts to the existing PDF exports for the same two
// buttons. Layout is a month-COLUMN grid (one tab per year), which mirrors the
// on-screen InvoiceTable — distinct from "Print for Manish", which stacks the
// months as vertical sections on a single sheet.
//
//   • variant "grid"  → one row per project; each month cell is the project
//     total for that (year, month), same value the InvoiceTable shows.
//   • variant "subs"  → each project expands into a bold total row followed by
//     its constituent lines (subs, primes, MSMM, and — for MHZ/MHZ PM JV
//     projects — the prime remainder), whose month values sum back to the total.
//     Linked ENG/PM views contain only MSMM's own total, just like InvoiceTable;
//     the JV firms and independent MSMM sub appear only in the MHZ/MHZ PM view.
//   • variant "msmm"  → one row per project; each month cell is MSMM's OWN
//     portion for that (year, month) — the value on the project's first (MSMM)
//     row in the InvoiceTable — instead of the project total. Same layout,
//     colors, and styling as "grid"; only the values differ. Backs the
//     "Print for Randy" button.
//
// The "subs" and "msmm" variants additionally carry three whole-project-scope
// summary columns per line — Contract (before the months) and Total Billed /
// Total Remaining (after the in-scope Total) — computed with the exact
// InvoiceTable math (Total Billed = Contract − Rollforward + attachment-gated
// Actuals from INVOICE_ACTUALS_MIN_YEAR onward; Remaining = Contract − Billed).
//
// Value resolution is shared with the InvoiceTable via the invoice-perspectives
// helpers so the numbers match the app exactly (incl. the independent MSMM sub
// on linked ENG↔MHZ / PM↔MHZ PM projects). Every sheet carries an export
// date+time banner. exceljs is dynamically imported so it stays out of the
// initial bundle until an export runs.

import {
  isHzPrimeType,
  invoicePerspectiveRole,
  invoicePerspectiveSiblingFor,
  perspectiveSubListBase,
  invoiceRemainderValue,
  linkedMsmmValue,
  normInvoicePerspectiveNumber,
} from "../invoice-perspectives.js";
import {
  MONEY_FMT,
  FONT,
  statusFill,
  safeSheetName,
  downloadWorkbook,
  manishDataWindow,
  manishPaymentStatus,
} from "./manish-xlsx.js";

const MONTHS_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const HEADER_INK = "FF6E6659"; // --text-muted-ish, italic timestamp/notes

// Fixed columns: A Proj# · B Name · C Type · D… months · last Total.
const PROJ_COL = 1;
const NAME_COL = 2;
const TYPE_COL = 3;
const FIRST_MONTH_COL = 4;

// Ascending, numeric-aware ("017" < "202401", "9" < "10").
function byProjNumber(a, b) {
  return String(a || "").localeCompare(String(b || ""), undefined, {
    numeric: true, sensitivity: "base",
  });
}

// [{year, monthIdx}] → [{ year, months:[idx…] }] ascending, de-duped.
function groupByYear(monthDescs) {
  const map = new Map();
  for (const d of monthDescs || []) {
    const y = Number(d.year);
    if (!Number.isFinite(y)) continue;
    if (!map.has(y)) map.set(y, new Set());
    map.get(y).add(Number(d.monthIdx));
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, set]) => ({ year, months: [...set].sort((a, b) => a - b) }));
}

// Per-(row, year, monthIdx) resolvers. `allRows` lets an HZ row locate its
// linked base (ENG/PM) row that owns the authoritative MSMM figures.
// `actualsMinYear` gates the Total-Billed "Actuals" sum (attachment-counted
// months) to INVOICE_ACTUALS_MIN_YEAR onward, mirroring the InvoiceTable —
// pre-2026 billing is already captured by Contract − Rollforward.
function makeResolvers(allRows, subInvoices, actualsMinYear = 2026, msmmCompanyId = "__msmm_sub__") {
  const entriesFor   = (r) => subInvoices?.get(r.sourceId) || [];
  const subListFor   = (r) => entriesFor(r).filter(s => (s.kind || "sub") === "sub");

  const partyAmt  = (s, y, i) => Number(s?.byYear?.[y]?.amounts?.[i] || 0);
  const partyPaid = (s, y, i) => !!(s?.byYear?.[y]?.paid && s.byYear[y].paid[i]);
  const partyFile = (s, y, i) => ((s?.byYear?.[y]?.files && s.byYear[y].files[i]) || []).length > 0;

  const siblings = new Map();
  const siblingFor = r => {
    if (!siblings.has(r)) siblings.set(r, invoicePerspectiveSiblingFor(r, allRows));
    return siblings.get(r);
  };
  const isLinkedBase = r => !isHzPrimeType(r.type) && !!siblingFor(r);
  const msmmSourceFor = r => isHzPrimeType(r.type) ? siblingFor(r) || r : r;
  const msmmAt = (r, y, i, displayMissingYear = false) => {
    const src = msmmSourceFor(r);
    const yr = src.byYear?.[y];
    if (!yr && !displayMissingYear) return 0;
    return linkedMsmmValue({
      linked: isLinkedBase(src),
      storedValue: yr?.msmmValues?.[i],
      total: Number(yr?.values?.[i] || 0),
      subValues: subListFor(src).map(s => partyAmt(s, y, i)),
    });
  };

  const projTotalAt = (r, y, i) => Number(r.byYear?.[y]?.values?.[i] || 0);
  const primePaidAt = (r, y, i) => !!(r.byYear?.[y]?.primePaid && r.byYear[y].primePaid[i]);
  const primeFileAt = (r, y, i) => ((r.byYear?.[y]?.primeFiles && r.byYear[y].primeFiles[i]) || []).length > 0;

  // ---- Contract / Total Billed / Total Remaining (whole-project scope) ----
  // Mirrors the InvoiceTable math exactly (tables.jsx):
  //   Total Billed    = Contract − Rollforward + Actuals(attached, ≥ actualsMinYear)
  //   Total Remaining = Contract − Total Billed
  // Rollforward = the stored "remaining to bill at year start", else the line's
  // full contract (nothing billed before the loaded window).
  const yearsOfRow = (r) => Object.keys(r?.byYear || {}).map(Number);
  const projectBilledAttached = (r) => yearsOfRow(r).reduce((a, y) => {
    if (y < actualsMinYear) return a;
    const yr = r.byYear?.[y]; if (!yr) return a;
    let t = 0;
    for (let m = 0; m < 12; m++) if (((yr.primeFiles || [])[m] || []).length > 0) t += Number(yr.values?.[m] || 0);
    return a + t;
  }, 0);
  const subBilledAttached = (s) => Object.entries(s?.byYear || {}).reduce((a, [y, yr]) => {
    if (Number(y) < actualsMinYear) return a;
    let t = 0;
    for (let m = 0; m < 12; m++) if (((yr?.files || [])[m] || []).length > 0) t += Number(yr?.amounts?.[m] || 0);
    return a + t;
  }, 0);
  // MSMM Actuals — a month's MSMM value counts only when the base row's
  // total/prime cell has an invoice attached (MSMM's attachments live on the
  // base ENG/PM row's prime store).
  const msmmBilledAttached = (r) => {
    const src = msmmSourceFor(r);
    return yearsOfRow(src).reduce((a, y) => {
      if (y < actualsMinYear) return a;
      const yr = src.byYear?.[y]; if (!yr) return a;
      let t = 0;
      for (let m = 0; m < 12; m++) if (((yr.primeFiles || [])[m] || []).length > 0) t += msmmAt(src, y, m);
      return a + t;
    }, 0);
  };
  // ---- Contract AMENDMENTS -----------------------------------------------
  // Contract Value = contract amount + Σ amendments, exactly as the on-screen
  // InvoiceTable computes it. App.jsx annotates each merged row with
  // `amendmentsTotal` and each real sub entry with `amendments` before calling
  // in; both fall back to 0/[] so an un-annotated caller gets the old numbers.
  const amdTotal = (list) => (list || []).reduce((a, x) => a + Number(x?.amount || 0), 0);
  const projContract = (r) => Number(r?.amount || 0) + Number(r?.amendmentsTotal || 0);
  const subContract  = (s) => Number(s?.contractAmount || 0) + amdTotal(s?.amendments);

  const msmmContract = (r) => {
    const src = msmmSourceFor(r);
    return linkedMsmmValue({
      linked: isLinkedBase(src),
      storedValue: src.msmmAmount,
      total: projContract(src),
      subValues: subListFor(src).map(subContract),
    });
  };
  const projectRollforward = (r) => (r.totalRemainingStart != null && r.totalRemainingStart !== "") ? Number(r.totalRemainingStart) : projContract(r);
  const subRollforward     = (s) => (s.remainingStart != null && s.remainingStart !== "") ? Number(s.remainingStart) : subContract(s);
  const msmmRollforward    = (r) => {
    const src = msmmSourceFor(r);
    return (src.remainingStart != null && src.remainingStart !== "") ? Number(src.remainingStart) : msmmContract(r);
  };
  const projectTotalBilled = (r) => projContract(r) - projectRollforward(r) + projectBilledAttached(r);
  const subTotalBilled     = (s) => subContract(s) - subRollforward(s) + subBilledAttached(s);
  const msmmTotalBilled    = (r) => msmmContract(r) - msmmRollforward(r) + msmmBilledAttached(r);

  // Select the same firms as InvoiceTable, then inject MSMM only on the JV
  // side. Shared project_subs are not the ENG/PM perspective's own breakdown.
  const breakdownFor = (r) => {
    const entries = perspectiveSubListBase({
      isPrimeRow: invoicePerspectiveRole(r, [r, siblingFor(r)].filter(Boolean)) === "Prime",
      mhzPerspectiveSub: isLinkedBase(r),
      primeEntry: entriesFor(r).find(s => s.kind === "prime"),
      subEntries: subListFor(r),
    });
    if (!isHzPrimeType(r.type)) return entries;
    const src = msmmSourceFor(r);
    if (src === r || entries.some(s => s.companyId === msmmCompanyId)) return entries;
    return [...entries, {
      kind: "sub", syntheticPerspective: true, companyId: msmmCompanyId, companyName: "MSMM",
      contractAmount: msmmContract(r), remainingStart: src.remainingStart,
      byYear: Object.fromEntries(yearsOfRow(src).map(y => [y, {
        amounts: Array.from({ length: 12 }, (_, i) => msmmAt(src, y, i)),
        paid: src.byYear[y].primePaid,
        files: src.byYear[y].primeFiles,
        invoiceNumbers: src.byYear[y].invoiceNumbers,
        invoiceId: src.byYear[y].id,
      }])),
    }];
  };

  return {
    breakdownFor, subListFor, partyAmt, partyPaid, partyFile, isLinkedBase,
    msmmAt, projTotalAt, primePaidAt, primeFileAt,
    msmmContract, projectTotalBilled, subTotalBilled, msmmTotalBilled,
    projContract, subContract,
  };
}

// The "All projects" window must follow the amounts actually exported too:
// stale base totals may have different months/years from independent MSMM.
export function invoiceSubsDataWindow({
  baseRows = [], allRows = baseRows, subInvoices = new Map(), msmmCompanyId, includeInvoiceDetails = false,
} = {}) {
  const R = makeResolvers(allRows, subInvoices, 2026, msmmCompanyId);
  return manishDataWindow(baseRows.map(r => {
    const linkedBase = R.isLinkedBase(r);
    const entries = R.breakdownFor(r);
    const years = new Set([
      ...Object.keys(r.byYear || {}),
      ...entries.flatMap(s => Object.keys(s.byYear || {})),
      ...(linkedBase ? R.subListFor(r).flatMap(s => Object.keys(s.byYear || {})) : []),
    ]);
    return { byYear: Object.fromEntries([...years].map(y => [y, {
      values: Array.from({ length: 12 }, (_, i) =>
        (linkedBase ? R.msmmAt(r, y, i, true) : R.projTotalAt(r, y, i)) ||
        entries.reduce((value, s) => value || R.partyAmt(s, y, i), 0) ||
        (includeInvoiceDetails && (R.primeFileAt(r, y, i) || R.primePaidAt(r, y, i) || r.byYear?.[y]?.invoiceNumbers?.[i] ||
          entries.some(s => R.partyFile(s, y, i) || R.partyPaid(s, y, i) || s.byYear?.[y]?.invoiceNumbers?.[i])) ? 1 : 0)),
    }])) };
  }));
}

// Build layout-ready sheet objects (pure — unit-testable without exceljs).
// Returns { sheets: [{ name, title, exportedAt, monthCols, rows, includedCount }], includedCount }.
// A project is skipped on a year's sheet when its exported amounts and (for
// Mark-Subs) its rendered breakdown have no activity in the in-scope months.
export function buildInvoiceGridSheets({
  variant = "grid",
  baseRows = [],
  allRows = baseRows,
  subInvoices = new Map(),
  monthDescs = [],
  titleFor = null,
  isActualMonth = () => true,
  exportedAt = "",
  actualsMinYear = 2026,
  msmmCompanyId = "__msmm_sub__",
  includeInvoiceDetails = false,
} = {}) {
  const R = makeResolvers(allRows, subInvoices, actualsMinYear, msmmCompanyId);
  const groups = groupByYear(monthDescs);
  // "subs" + "msmm" carry three whole-project-scope summary columns per line
  // (Contract · Total Billed · Total Remaining), mirroring the InvoiceTable's
  // pinned pair + Contract column. The plain Mark grid stays unchanged.
  const hasSummary = variant !== "grid";
  const displayNumber = (r) => isHzPrimeType(r.type) ? (r.mhzProjectNumber || r.projectNumber) : r.projectNumber;
  const displayName   = (r) => isHzPrimeType(r.type) ? (r.mhzProjectName || r.name) : r.name;

  let includedTotal = 0;

  const sheets = groups.map(({ year, months }) => {
    const monthCols = months.map(i => ({
      monthIdx: i,
      label: `${MONTHS_SHORT[i]} ${year}`,
      isActual: !!isActualMonth(year, i),
    }));
    const projects = [...baseRows].sort((a, b) => byProjNumber(displayNumber(a), displayNumber(b)));

    const rows = [];
    let included = 0;

    const cellsFor = (fillPaid, fillFile, valueAt, hasProjectBill = () => false, detailsAt = () => ({})) =>
      monthCols.map(mc => {
        const value = valueAt(mc.monthIdx);
        const isActual = mc.isActual || hasProjectBill(mc.monthIdx);
        const paid = fillPaid(mc.monthIdx);
        const hasFile = fillFile(mc.monthIdx);
        return { value, fill: isActual ? statusFill(paid, hasFile, value) : null,
          ...(includeInvoiceDetails ? { ...detailsAt(mc.monthIdx), paid, isActual,
            status: manishPaymentStatus({ paid, hasFile, amount: value, isActual }) } : {}) };
      });

    for (const r of projects) {
      const proj = displayNumber(r);
      const name = displayName(r);
      const type = r.type || "ENG";
      const projectKey = `${type}:${r.sourceId || normInvoicePerspectiveNumber(r.projectNumber) || r.id}`;
      const lineDetails = (lineKey, partyName, extra = {}) => includeInvoiceDetails ? {
        key: `${projectKey}:${lineKey}`, projectKey, projectNumber: proj, projectName: name, projectType: type,
        partyName, ...extra,
      } : {};
      const projectDetailsAt = i => ({ files: r.byYear?.[year]?.primeFiles?.[i] || [],
        invoiceId: r.byYear?.[year]?.id || null, invoiceNumber: r.byYear?.[year]?.invoiceNumbers?.[i] || null, paidAt: null });

      // Whole-project-scope summaries (year-independent — the same on every
      // sheet). summarize() derives Remaining as Contract − Billed at each line.
      const summarize = (contract, billed) => ({
        contract: Number(contract || 0),
        billed: Number(billed || 0),
        remaining: Number(contract || 0) - Number(billed || 0),
      });

      // A linked ENG/PM view shows only MSMM, including its total/footer.
      // Use that same metric for both export values and year inclusion.
      const linkedBase = variant === "subs" && R.isLinkedBase(r);
      const valueAt = variant === "msmm" || linkedBase
        ? (i) => R.msmmAt(r, year, i, linkedBase)
        : (i) => R.projTotalAt(r, year, i);
      const projCells = cellsFor(
        (i) => R.primePaidAt(r, year, i),
        (i) => R.primeFileAt(r, year, i),
        valueAt,
        variant === "subs" ? (i) => R.primeFileAt(r, year, i) : undefined,
        projectDetailsAt,
      );
      const entries = variant === "subs" ? R.breakdownFor(r) : [];
      // A zero JV total can still contain offsetting sub/remainder activity.
      const hasBreakdownActivity = entries.some(s => monthCols.some(mc => R.partyAmt(s, year, mc.monthIdx)));
      const hasDocuments = includeInvoiceDetails && (projCells.some(c => c.paid || c.files?.length || c.invoiceNumber) ||
        entries.some(s => monthCols.some(mc => R.partyFile(s, year, mc.monthIdx) || R.partyPaid(s, year, mc.monthIdx) || s.byYear?.[year]?.invoiceNumbers?.[mc.monthIdx])));
      if (!projCells.some(c => c.value) && !hasBreakdownActivity && !hasDocuments) continue;
      included += 1;

      if (variant === "msmm") {
        rows.push({
          proj, name, type, level: 0, bold: false, cells: projCells,
          ...summarize(R.msmmContract(r), R.msmmTotalBilled(r)),
        });
        continue;
      }
      if (variant !== "subs") {
        rows.push({ proj, name, type, level: 0, bold: false, cells: projCells });
        continue;
      }

      // subs variant — total row + constituent lines.
      rows.push({
        proj, name, type, level: 0, bold: true, cells: projCells,
        ...lineDetails("total", linkedBase ? "MSMM" : "Project total", {
          paidLabel: isHzPrimeType(r.type) ? "Project invoice paid" : "Received by MSMM",
          paymentNote: !linkedBase && !isHzPrimeType(r.type) ? "Project total and MSMM use the same recorded payment status." : "",
        }),
        ...summarize(
          linkedBase ? R.msmmContract(r) : R.projContract(r),
          linkedBase ? R.msmmTotalBilled(r) : R.projectTotalBilled(r)),
      });
      const hasProjectBill = (i) => R.primeFileAt(r, year, i);

      // HZ prime remainder (base ENG/PM projects have none: total = MSMM + subs).
      if (isHzPrimeType(r.type)) {
        const rem = cellsFor(
          (i) => R.primePaidAt(r, year, i),
          (i) => R.primeFileAt(r, year, i),
          (i) => invoiceRemainderValue(R.projTotalAt(r, year, i), entries.map(s => R.partyAmt(s, year, i))),
          hasProjectBill,
          projectDetailsAt,
        );
        // Remainder summary mirrors the in-app HZ white first row: project-scope
        // value minus every constituent line (real subs + MSMM), per column.
        const remContract = invoiceRemainderValue(R.projContract(r), entries.map(R.subContract));
        const remBilled = invoiceRemainderValue(R.projectTotalBilled(r), entries.map(R.subTotalBilled));
        rows.push({
          proj: "", name: "MHZ (prime)", type: "Prime", level: 1, bold: false, cells: rem,
          ...lineDetails("remainder", "MHZ (prime)", { paidLabel: "Prime portion paid", paymentNote: "The prime remainder uses the project invoice and its recorded payment status." }),
          ...summarize(remContract, remBilled),
        });
      }

      for (const s of entries) {
        const disc = s.discipline ? ` (${s.discipline})` : "";
        const prime = s.kind === "prime";
        rows.push({
          proj: "", name: s.syntheticPerspective ? "MSMM" : `${prime ? "Prime" : "Sub"} · ${s.companyName || (prime ? "Prime" : "Sub")}${disc}`,
          type: s.syntheticPerspective ? "MSMM" : prime ? "Prime" : "Sub", level: 1, bold: false,
          ...lineDetails(s.syntheticPerspective ? "msmm" : `${s.kind || "sub"}:${s.companyId}`, s.companyName || (prime ? "Prime" : "Sub"), {
            isSub: !s.syntheticPerspective && !prime && s.companyId !== msmmCompanyId,
            paidLabel: !s.syntheticPerspective && !prime && s.companyId !== msmmCompanyId ? "Paid to sub" : "Received by MSMM",
          }),
          cells: cellsFor((i) => R.partyPaid(s, year, i), (i) => R.partyFile(s, year, i), (i) => R.partyAmt(s, year, i), hasProjectBill,
            i => ({ files: s.byYear?.[year]?.files?.[i] || [], paidAt: s.byYear?.[year]?.paidAt?.[i] || null,
              invoiceId: s.byYear?.[year]?.subInvoiceIds?.[i] || s.byYear?.[year]?.invoiceId || null,
              invoiceNumber: s.byYear?.[year]?.invoiceNumbers?.[i] || null })),
          ...summarize(R.subContract(s), R.subTotalBilled(s)),
        });
      }

      // Linked base views already consist of MSMM alone; JV views carry it in
      // entries with the base row's own paid/files. Ordinary projects retain
      // their derived MSMM line.
      if (!linkedBase && !isHzPrimeType(r.type)) {
        const msmm = cellsFor(
          (i) => R.primePaidAt(r, year, i),
          (i) => R.primeFileAt(r, year, i),
          (i) => R.msmmAt(r, year, i, true),
          hasProjectBill,
          projectDetailsAt,
        );
        if (msmm.some(c => c.value)) rows.push({
          proj: "", name: "MSMM", type: "MSMM", level: 1, bold: false, cells: msmm,
          ...lineDetails("msmm", "MSMM", { paidLabel: "Received by MSMM", paymentNote: "MSMM and project total use the same recorded payment status." }),
          ...summarize(R.msmmContract(r), R.msmmTotalBilled(r)),
        });
      }

      rows.push({ spacer: true, cells: monthCols.map(() => ({ value: null })) });
    }

    // Trim a trailing spacer.
    while (rows.length && rows[rows.length - 1].spacer) rows.pop();

    // Row totals (Σ in-scope months).
    for (const row of rows) {
      row.total = row.spacer ? null : row.cells.reduce((a, c) => a + (Number(c.value) || 0), 0);
    }

    includedTotal = Math.max(includedTotal, included);
    return {
      name: String(year),
      title: titleFor ? titleFor(year) : "",
      exportedAt,
      monthCols,
      rows,
      hasSummary,
      includedCount: included,
    };
  }).filter(s => s.rows.length > 0);

  return { sheets, includedCount: includedTotal };
}

function paintGridSheet(ws, sheet, exportedAt) {
  const { monthCols = [], rows = [], title = "", hasSummary = false } = sheet;
  // With summaries, a "Contract" column slots in before the months and the
  // "Total Billed" / "Total Remaining" pair follows the in-scope "Total" —
  // mirroring the InvoiceTable's Contract column + pinned end pair.
  const contractCol = hasSummary ? FIRST_MONTH_COL : null;
  const firstMonthCol = hasSummary ? FIRST_MONTH_COL + 1 : FIRST_MONTH_COL;
  const totalCol = firstMonthCol + monthCols.length;
  const billedCol = hasSummary ? totalCol + 1 : null;
  const remainCol = hasSummary ? totalCol + 2 : null;
  const lastCol = hasSummary ? remainCol : totalCol;

  const styleC = (cell, { money = false, bold = false, fill = null, size = null, italic = false, color = null, indent = 0, align = "left" } = {}) => {
    cell.font = {
      ...FONT,
      ...(bold ? { bold: true } : {}),
      ...(size ? { size } : {}),
      ...(italic ? { italic: true } : {}),
      ...(color ? { color: { argb: color } } : {}),
    };
    cell.alignment = { horizontal: align, vertical: "middle", ...(indent ? { indent } : {}) };
    if (money) cell.numFmt = MONEY_FMT;
    if (fill) cell.fill = fill;
  };

  let rowNum = 1;

  // Export timestamp — every sheet.
  if (exportedAt) {
    ws.mergeCells(rowNum, PROJ_COL, rowNum, lastCol);
    const c = ws.getRow(rowNum).getCell(PROJ_COL);
    c.value = `Exported ${exportedAt}`;
    styleC(c, { italic: true, size: 10, color: HEADER_INK });
    rowNum += 1;
  }

  // Title banner.
  if (title) {
    ws.mergeCells(rowNum, PROJ_COL, rowNum, lastCol);
    const t = ws.getRow(rowNum).getCell(PROJ_COL);
    t.value = title;
    t.font = { ...FONT, bold: true, size: 14 };
    t.alignment = { horizontal: "left", vertical: "middle", wrapText: true };
    ws.getRow(rowNum).height = 30;
    rowNum += 2;
  }

  // Header row.
  const hdr = ws.getRow(rowNum);
  const setH = (col, text) => { const cc = hdr.getCell(col); cc.value = text; styleC(cc, { bold: true }); };
  setH(PROJ_COL, "Project No.");
  setH(NAME_COL, "Project Name");
  setH(TYPE_COL, "Type");
  if (hasSummary) setH(contractCol, "Contract");
  monthCols.forEach((mc, i) => setH(firstMonthCol + i, mc.label));
  setH(totalCol, "Total");
  if (hasSummary) { setH(billedCol, "Total Billed"); setH(remainCol, "Total Remaining"); }
  rowNum++;

  // Data rows.
  for (const row of rows) {
    if (row.spacer) { rowNum++; continue; }
    const r = ws.getRow(rowNum);
    const indent = row.level ? 1 : 0;

    const projCell = r.getCell(PROJ_COL);
    projCell.value = row.proj || "";
    styleC(projCell, { bold: row.bold });

    const nameCell = r.getCell(NAME_COL);
    nameCell.value = row.name || "";
    styleC(nameCell, { bold: row.bold, indent });

    const typeCell = r.getCell(TYPE_COL);
    typeCell.value = row.type || "";
    styleC(typeCell, { bold: row.bold });

    const moneyAt = (col, value, { bold = row.bold } = {}) => {
      const cell = r.getCell(col);
      cell.value = (value != null && value !== 0) ? Number(value) : null;
      styleC(cell, { money: true, bold });
    };
    if (hasSummary) moneyAt(contractCol, row.contract);

    row.cells.forEach((c, i) => {
      const cell = r.getCell(firstMonthCol + i);
      cell.value = (c.value != null && c.value !== 0) ? Number(c.value) : null;
      styleC(cell, { money: true, bold: row.bold, fill: c.fill });
    });

    moneyAt(totalCol, row.total, { bold: true });
    if (hasSummary) { moneyAt(billedCol, row.billed); moneyAt(remainCol, row.remaining); }

    rowNum++;
  }

  // Column widths.
  ws.getColumn(PROJ_COL).width = 12;
  ws.getColumn(NAME_COL).width = 34;
  ws.getColumn(TYPE_COL).width = 9;
  if (hasSummary) ws.getColumn(contractCol).width = 14;
  monthCols.forEach((_, i) => { ws.getColumn(firstMonthCol + i).width = 13; });
  ws.getColumn(totalCol).width = 15;
  if (hasSummary) { ws.getColumn(billedCol).width = 14; ws.getColumn(remainCol).width = 16; }
}

export async function buildInvoiceGridWorkbookObject({ sheets = [], exportedAt = "" } = {}) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "MSMM Beacon";
  const list = sheets.length ? sheets : [{ name: "Invoices", monthCols: [], rows: [] }];
  for (const sheet of list) {
    const ws = wb.addWorksheet(safeSheetName(sheet.name));
    paintGridSheet(ws, sheet, sheet.exportedAt || exportedAt);
  }
  return wb;
}

export async function exportInvoiceGridWorkbook(payload, filename = "invoice-mark.xlsx") {
  const wb = await buildInvoiceGridWorkbookObject(payload);
  await downloadWorkbook(wb, filename);
}
