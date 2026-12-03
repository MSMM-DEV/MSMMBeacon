import {
  buildManishExportData, manishDataWindow, manishMonthDescsBetween,
} from "../utils/manish-xlsx.js";

export const INVOICE_TYPES = ["ENG", "PM", "MHZ", "MHZ PM"];

// Calculate once, then display/export the same rows. In particular, keep all
// types available to the exporter for linked-perspective MSMM resolution.
export function buildManishView({ rows = [], subInvoices = new Map(), monthDescs = [], types = ["ENG"], query = "", isActualMonth = () => true }) {
  const data = buildManishExportData({
    baseRows: rows.filter(r => (r.billingState || "active") === "active" && types.includes(r.type || "ENG")),
    allRows: rows, subInvoices, monthDescs, isActualMonth,
  });
  const needle = query.trim().toLocaleLowerCase();
  const visible = data.rows.filter(r => !needle ||
    [r.projectNumber, r.name, ...r.months.map(m => m.invoiceNumber)]
      .some(value => String(value || "").toLocaleLowerCase().includes(needle)));
  visible.sort((a, b) => String(a.projectNumber || "").localeCompare(String(b.projectNumber || ""), undefined, { numeric: true, sensitivity: "base" }) || INVOICE_TYPES.indexOf(a.type) - INVOICE_TYPES.indexOf(b.type));
  return { ...data, totalCount: data.includedCount, rows: visible, includedCount: visible.length };
}

function parseMonth(value) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value || "")) throw new Error("Choose a valid start and end month.");
  const [year, month] = value.split("-").map(Number);
  if (year < 2020 || year > 2100) throw new Error("Choose a year between 2020 and 2100.");
  return { year, month: month - 1 };
}

export function manishPeriodMonths(options, rows = []) {
  switch (options.mode) {
    case "all": {
      const w = manishDataWindow(rows);
      return w ? manishMonthDescsBetween(w.startYear, w.startMonth, w.endYear, w.endMonth) : [];
    }
    case "years": {
      const years = [...new Set(options.years || [])].map(Number).sort((a, b) => a - b);
      if (!years.length || years.some(y => !Number.isInteger(y) || y < 2020 || y > 2100)) throw new Error("Select at least one valid year.");
      return years.flatMap(y => manishMonthDescsBetween(y, 0, y, 11));
    }
    case "custom": {
      const start = parseMonth(options.start), end = parseMonth(options.end);
      const months = manishMonthDescsBetween(start.year, start.month, end.year, end.month);
      if (!months.length) throw new Error("The end month must be on or after the start month.");
      return months;
    }
    default: return options.rollingMonths || [];
  }
}

export function invoiceDetail(data, selection) {
  if (!selection) return null;
  const row = data?.rows.find(r => r.key === selection.rowKey);
  const monthIndex = row?.months.findIndex(m => m.year === selection.year && m.monthIdx === selection.monthIdx);
  const month = row?.months[monthIndex];
  if (!month) return null;
  const partyIndex = selection.companyId == null ? -1 : month.subs.findIndex(s => s.companyId === selection.companyId);
  if (selection.companyId != null && partyIndex < 0) return null;
  const sub = partyIndex < 0 ? null : month.subs[partyIndex];
  return {
    row, month, monthTitle: data.monthTitles[monthIndex],
    partyName: sub ? row.subNames[partyIndex] : selection.scope === "total" ? "Project total" : "MSMM",
    amount: sub ? sub.amount : selection.scope === "total"
      ? Number(month.msmmAmount || 0) + month.subs.reduce((sum, s) => sum + Number(s.amount || 0), 0)
      : month.msmmAmount,
    paid: sub ? sub.paid : month.primePaid,
    paidAt: sub?.paidAt || null,
    files: sub ? sub.files || [] : month.primeFiles || [],
    isSub: !!sub,
  };
}
