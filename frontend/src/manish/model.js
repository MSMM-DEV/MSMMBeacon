import { manishMonthDescsBetween } from "../utils/manish-xlsx.js";
import { buildInvoiceGridSheets, invoiceSubsDataWindow } from "../utils/mark-xlsx.js";
import { invoicePerspectiveSiblingFor } from "../invoice-perspectives.js";
import { groupAmendments, amendmentsForInvoiceIds, amendmentsForSub, amendmentsTotal } from "../invoice-amendments.js";

export const INVOICE_TYPES = ["ENG", "PM", "MHZ", "MHZ PM"];

// The companion and its workbook consume the same Mark-Subs model. Keep all
// active types available to resolve the independent MSMM perspective.
export function buildManishView({ rows = [], subInvoices = new Map(), amendments = [], monthDescs = [], types = ["ENG"], query = "", isActualMonth = () => true, actualsMinYear = 2026, msmmCompanyId }) {
  const active = rows.filter(r => (r.billingState || "active") === "active");
  const index = groupAmendments(amendments);
  const annotated = active.map(r => {
    const ids = new Set([...(r.groupIds || [r.id]), ...Object.values(r.byYear || {}).map(y => y.id)]);
    const sibling = invoicePerspectiveSiblingFor(r, rows);
    if (sibling) {
      for (const id of [...(sibling.groupIds || [sibling.id]), ...Object.values(sibling.byYear || {}).map(y => y.id)]) ids.add(id);
    }
    return { ...r, amendmentsTotal: amendmentsTotal(amendmentsForInvoiceIds(index.byInvoiceId, ids)) };
  });
  const firms = new Map([...subInvoices].map(([projectId, entries]) => [projectId,
    entries.map(s => ({ ...s, amendments: amendmentsForSub(index.bySubKey, projectId, s.companyId, s.kind) }))]));
  const data = buildInvoiceGridSheets({ variant: "subs", includeInvoiceDetails: true,
    baseRows: annotated.filter(r => types.includes(r.type || "ENG")), allRows: annotated,
    subInvoices: firms, monthDescs, isActualMonth, actualsMinYear, msmmCompanyId,
  });
  const needle = query.trim().toLocaleLowerCase();
  const projects = new Set(), matches = new Set();
  for (const sheet of data.sheets) for (const row of sheet.rows) {
    if (row.spacer) continue;
    projects.add(row.projectKey);
    if (!needle || [row.projectNumber, row.projectName, row.name, ...row.cells.map(c => c.invoiceNumber)]
      .some(value => String(value || "").toLocaleLowerCase().includes(needle))) matches.add(row.projectKey);
  }
  return { ...data, totalCount: projects.size, includedCount: matches.size,
    sheets: data.sheets.map(s => ({ ...s, rows: s.rows.filter(r => !r.spacer && matches.has(r.projectKey)),
      includedCount: new Set(s.rows.filter(r => !r.spacer && matches.has(r.projectKey)).map(r => r.projectKey)).size,
    })).filter(s => s.rows.length),
  };
}

function parseMonth(value) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value || "")) throw new Error("Choose a valid start and end month.");
  const [year, month] = value.split("-").map(Number);
  if (year < 2020 || year > 2100) throw new Error("Choose a year between 2020 and 2100.");
  return { year, month: month - 1 };
}

export function manishPeriodMonths(options, rows = [], context = {}) {
  switch (options.mode) {
    case "all": {
      const w = invoiceSubsDataWindow({ baseRows: rows, ...context, includeInvoiceDetails: true });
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
  const sheet = data?.sheets?.find(s => Number(s.name) === selection.year);
  const row = sheet?.rows.find(r => r.key === selection.rowKey);
  const monthIndex = sheet?.monthCols.findIndex(m => m.monthIdx === selection.monthIdx);
  const month = row?.cells[monthIndex];
  if (!month) return null;
  return {
    row: { projectNumber: row.projectNumber, type: row.projectType, name: row.projectName },
    month, monthTitle: sheet.monthCols[monthIndex].label, partyName: row.partyName,
    amount: month.value, paid: month.paid, paidAt: month.paidAt, files: month.files || [],
    isSub: !!row.isSub, paidLabel: row.paidLabel, paymentNote: row.paymentNote,
  };
}
