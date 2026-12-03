import React from "react";
import { fmtMoney } from "../data.js";
import { Icon } from "../icons.jsx";
import { manishPaymentStatus } from "../utils/manish-xlsx.js";

const statusLabel = { paid: "Paid", submitted: "Submitted", unpaid: "Unpaid", empty: "No amount recorded", projection: "Projection" };
export const monthSectionId = index => `manish-month-${index}`;

function InvoiceValue({ row, month, monthIndex, partyIndex = null, scope = "msmm", value, onOpen }) {
  const sub = partyIndex == null ? null : month.subs[partyIndex];
  const paid = sub ? sub.paid : month.primePaid;
  const files = sub ? sub.files || [] : month.primeFiles || [];
  const status = manishPaymentStatus({ paid, hasFile: files.length > 0, amount: value, isActual: month.isActual });
  const party = sub ? row.subNames[partyIndex] : scope === "total" ? "Project total" : "MSMM";
  const canOpen = Number(value || 0) !== 0 || paid || files.length > 0;
  const text = scope === "total" || Number(value || 0) !== 0 ? fmtMoney(value || 0) : "";
  const label = `${party}, project ${row.projectNumber}, ${statusLabel[status]}, ${files.length ? `${files.length} attached invoice${files.length > 1 ? "s" : ""}` : "No invoice attached"}`;
  return (
    <td className="mi-amount" data-status={status}>
      {canOpen ? <button type="button" className="mi-cell-action" aria-label={label} title={label}
        onClick={event => onOpen({ rowKey: row.key, year: month.year, monthIdx: month.monthIdx, companyId: sub?.companyId || null, scope: sub ? "sub" : scope }, event)}>
        <span>{text}</span>
        {files.length > 0 ? <span className="mi-file-count"><Icon name="file" size={12}/>{files.length}</span>
          : paid ? <Icon name="check" size={12}/> : null}
      </button> : text}
    </td>
  );
}

export function InvoiceSheet({ data, onOpen }) {
  if (!data?.rows.length) return <main className="mi-empty" aria-live="polite">
    <Icon name="search" size={28}/><h2>No matching projects</h2><p>Try another type, period, or search.</p>
  </main>;
  if (!data.monthTitles.length) return <main className="mi-empty"><h2>No dated invoice data</h2><p>Choose a year or a custom month range.</p></main>;
  const headers = ["Project No.", "Project Name", "Invoice No.", "Total Invoice", "MSMM",
    ...Array.from({ length: data.maxSubs }, (_, i) => [`Sub ${i + 1} Name`, `Sub ${i + 1} Amount`]).flat()];
  const mixedTypes = data.rows.some(r => r.type !== data.rows[0].type);
  return <main className="mi-sheet-scroll" aria-label="Monthly invoice spreadsheet" tabIndex={0}>
    {data.monthTitles.map((title, monthIndex) => <section className="mi-month-section" key={title} id={monthSectionId(monthIndex)} aria-label={title}>
    <table className="mi-sheet">
      <caption className="sr-only">Monthly invoices, sorted by project number. Select an invoice number or amount to view its documents and payment details.</caption>
      <colgroup>{headers.map((header, i) => <col key={header} className={i === 1 ? "mi-col-project" : i === 2 ? "mi-col-invoice" : i >= 5 && (i - 5) % 2 === 0 ? "mi-col-company" : "mi-col-value"}/>)}</colgroup>
      <thead>
        <tr className="mi-month-row"><th colSpan={headers.length}><span>{title}</span><small>{data.rows[0]?.months[monthIndex]?.isActual ? "Actual" : "Projection"}</small></th></tr>
        <tr className="mi-column-row">{headers.map(header => <th scope="col" key={header}>{header}</th>)}</tr>
      </thead><tbody>
        {data.rows.map(row => {
          const month = row.months[monthIndex];
          const total = Number(month.msmmAmount || 0) + month.subs.reduce((sum, sub) => sum + Number(sub.amount || 0), 0);
          return <tr key={row.key} className="mi-project-row">
            <td className="mi-project-number">{row.projectNumber}{mixedTypes && <small>{row.type}</small>}</td>
            <td className="mi-project-name">{row.name}</td>
            <td className="mi-invoice-number">{month.invoiceNumber || month.primeFiles?.length ? <button type="button" className="mi-cell-action"
              aria-label={`View invoice ${month.invoiceNumber || "documents"} for project ${row.projectNumber}, ${title}`}
              onClick={event => onOpen({ rowKey: row.key, year: month.year, monthIdx: month.monthIdx, companyId: null, scope: "total" }, event)}>
              <span>{month.invoiceNumber || "View invoice"}</span>
              {!!month.primeFiles?.length && <span className="mi-file-count"><Icon name="file" size={12}/>{month.primeFiles.length}</span>}
            </button> : null}</td>
            <InvoiceValue row={row} month={month} monthIndex={monthIndex} scope="total" value={total} onOpen={onOpen}/>
            <InvoiceValue row={row} month={month} monthIndex={monthIndex} value={month.msmmAmount} onOpen={onOpen}/>
            {Array.from({ length: data.maxSubs }, (_, partyIndex) => {
              const sub = month.subs[partyIndex] || {};
              const status = manishPaymentStatus({ paid: sub.paid, hasFile: (sub.files || []).length > 0, amount: sub.amount, isActual: month.isActual });
              return <React.Fragment key={partyIndex}>
                <td className="mi-sub-name" data-status={status}>{row.subNames[partyIndex]}</td>
                <InvoiceValue row={row} month={month} monthIndex={monthIndex} partyIndex={partyIndex} value={sub.amount} onOpen={onOpen}/>
              </React.Fragment>;
            })}
          </tr>;
        })}
      </tbody>
    </table>
    </section>)}
  </main>;
}
