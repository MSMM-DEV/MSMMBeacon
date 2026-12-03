import React from "react";
import { fmtMoney } from "../data.js";
import { Icon } from "../icons.jsx";

const statusLabel = { paid: "Paid", submitted: "Submitted", unpaid: "Unpaid", empty: "No amount recorded", projection: "Projection" };
const moneyWidth = (value, indicator = 0) => fmtMoney(value || 0).length * 7 + 14 + indicator;

function InvoiceValue({ row, cell, column, year, onOpen }) {
  const files = cell.files || [];
  const canOpen = Number(cell.value || 0) !== 0 || cell.paid || files.length > 0 || cell.invoiceNumber;
  const label = `${row.partyName}, project ${row.projectNumber}, ${column.label}, ${statusLabel[cell.status]}, ${cell.invoiceNumber ? `invoice ${cell.invoiceNumber}, ` : ""}${files.length ? `${files.length} attached invoice${files.length > 1 ? "s" : ""}` : "No invoice attached"}`;
  return <td className="mi-amount" data-status={cell.status}>
    {canOpen ? <button type="button" className="mi-cell-action" aria-label={label} title={label}
      onClick={event => onOpen({ rowKey: row.key, year, monthIdx: column.monthIdx }, event)}>
      <span>{fmtMoney(cell.value || 0)}</span>
      {files.length > 0 ? <span className="mi-file-count"><Icon name="file" size={11}/>{files.length}</span>
        : cell.paid ? <Icon name="check" size={11}/> : null}
    </button> : row.level === 0 ? <span className="mi-zero">—</span> : null}
  </td>;
}

export function InvoiceSheet({ data, activeYear, onOpen }) {
  if (!data?.sheets.length) return <main className="mi-empty" aria-live="polite">
    <Icon name="search" size={28}/><h2>No matching projects</h2><p>Try another type, period, or search.</p>
  </main>;
  const shownYear = data.sheets.some(s => s.name === String(activeYear)) ? String(activeYear) : data.sheets[0].name;
  return <main className="mi-sheet-scroll" aria-label="Mark-Subs invoice spreadsheet" tabIndex={0}>
    {data.sheets.map(sheet => {
      const monthWidths = sheet.monthCols.map((_, i) => Math.max(90, ...sheet.rows.map(r => {
        const cell = r.cells[i], count = cell.files?.length || 0;
        return moneyWidth(cell.value, count ? 13 + String(count).length * 6 : cell.paid ? 11 : 0);
      })));
      const summaryWidths = ["contract", "total", "billed", "remaining"].map(key => Math.max(90, ...sheet.rows.map(r => moneyWidth(r[key]))));
      const fixedWidth = 68 + 48 + [...monthWidths, ...summaryWidths].reduce((sum, width) => sum + width, 0);
      return <section className="mi-year-section" key={sheet.name} data-active={sheet.name === shownYear} aria-label={`${sheet.name} invoices`}>
      <table className="mi-sheet" style={{ width: `calc(var(--mi-name-width, 222px) + ${fixedWidth}px)` }}>
        <caption className="sr-only">{sheet.name} · Print for Mark - Subs. Months across columns, firms under each project. Select an amount to view invoices and payment details.</caption>
        <colgroup><col className="mi-col-number"/><col className="mi-col-project"/><col className="mi-col-type"/><col className="mi-col-value" style={{width:summaryWidths[0]}}/>
          {sheet.monthCols.map((c, i) => <col key={c.monthIdx} className="mi-col-value" style={{width:monthWidths[i]}}/>)}
          {summaryWidths.slice(1).map((width, i) => <col key={i} className="mi-col-value" style={{width}}/>)}
        </colgroup>
        <thead><tr className="mi-column-row">
          <th scope="col" className="mi-pin-number">Project No.</th><th scope="col" className="mi-pin-name">Project / Firm</th><th scope="col">Type</th>
          <th scope="col" title="Whole project contract, including amendments">Contract</th>
          {sheet.monthCols.map(c => <th scope="col" key={c.monthIdx} title={`${c.label} · ${c.isActual ? "Actual" : "Projection unless invoiced"}`}>{c.label.replace(` ${sheet.name}`, "")}<small>{c.isActual ? "Actual" : "Proj."}</small></th>)}
          <th scope="col" title="Sum of the months in this period">Total</th><th scope="col" title="Billed across all years">Total Billed</th><th scope="col" title="Contract less total billed">Remaining</th>
        </tr></thead>
        <tbody>{sheet.rows.map(row => <tr key={row.key} className={row.level === 0 ? "mi-project-row" : "mi-firm-row"}>
          <td className="mi-project-number mi-pin-number">{row.proj}</td>
          <th scope="row" className="mi-project-name mi-pin-name" title={row.name}>{row.name}</th>
          <td className="mi-line-type">{row.type}</td>
          <td className="mi-summary mi-contract">{fmtMoney(row.contract)}</td>
          {row.cells.map((cell, index) => <InvoiceValue key={sheet.monthCols[index].monthIdx} row={row} cell={cell} column={sheet.monthCols[index]} year={Number(sheet.name)} onOpen={onOpen}/>)}
          <td className="mi-summary mi-period-total">{fmtMoney(row.total)}</td>
          <td className="mi-summary">{fmtMoney(row.billed)}</td><td className="mi-summary">{fmtMoney(row.remaining)}</td>
        </tr>)}</tbody>
      </table>
    </section>; })}
  </main>;
}
