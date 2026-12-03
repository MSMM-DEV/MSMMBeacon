import React, { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../icons.jsx";
import {
  mergeInvoiceYears, defaultWindowStartAbs, monthDescsForWindow,
  isActualInvoiceMonth, THIS_YEAR,
} from "../data.js";
import { manishAvailableYears, exportManishWorkbook } from "../utils/manish-xlsx.js";
import { usePwa } from "../pwa.js";
import { PwaUpdateToast } from "../pwa-ui.jsx";
import { buildManishView, INVOICE_TYPES, invoiceDetail, manishPeriodMonths } from "./model.js";
import { useInvoiceWorkspace } from "./use-workspace.js";
import { InvoiceSheet, monthSectionId } from "./Sheet.jsx";
import { DocumentPanel } from "./DocumentPanel.jsx";
import { InstallApp } from "./Install.jsx";

const BEACON_URL = import.meta.env.VITE_BEACON_APP_URL || "https://beacon.msmm-ai.com";
const PREFS_KEY = "beacon.manish.view.v1";
const timeText = date => date?.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

function initialView() {
  const fallback = { mode: "rolling", types: ["ENG"], years: [THIS_YEAR], start: `${THIS_YEAR}-01`, end: `${THIS_YEAR}-12`, windowStart: defaultWindowStartAbs() };
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "null");
    if (!saved) return fallback;
    const types = INVOICE_TYPES.filter(t => saved.types?.includes(t));
    return { ...fallback, ...saved, mode: ["rolling", "years", "custom", "all"].includes(saved.mode) ? saved.mode : "rolling", types: types.length ? types : ["ENG"] };
  } catch { return fallback; }
}

function Login({ onLogin, error: outerError }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submit = async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true); setError("");
    try { await onLogin(form.get("email"), form.get("password")); }
    catch (err) { setError(err.message); }
    finally { setPending(false); }
  };
  return <main className="mi-entry"><form className="mi-login" onSubmit={submit}>
    <img src="/manish-icon.svg" alt="" width="48" height="48"/>
    <h1>Your invoice sheet,<br/>one click away.</h1>
    <p>Sign in with your Beacon email and password to see live invoices, payments, and documents.</p>
    <label>Email<input name="email" type="email" autoComplete="username" required autoFocus/></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required/></label>
    {(error || outerError) && <p className="mi-form-error" role="alert">{error || outerError}</p>}
    <button className="mi-button mi-button-primary" disabled={pending}>{pending ? "Signing in…" : "Open invoices"}</button>
    <a href={BEACON_URL} target="_blank" rel="noopener noreferrer">Open MSMM Beacon</a>
  </form></main>;
}

export default function ManishApp() {
  const workspace = useInvoiceWorkspace();
  const { online } = usePwa();
  const [view, setView] = useState(initialView);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState(null);
  const [exportState, setExportState] = useState({ pending: false, error: "" });
  const openerRef = useRef(null);
  const rows = useMemo(() => mergeInvoiceYears(workspace.data?.invoices || []), [workspace.data]);
  const scopedRows = useMemo(() => rows.filter(r => (r.billingState || "active") === "active" && view.types.includes(r.type || "ENG")), [rows, view.types]);
  const period = useMemo(() => {
    try { return { months: manishPeriodMonths({ ...view, rollingMonths: monthDescsForWindow(view.windowStart) }, scopedRows), error: "" }; }
    catch (error) { return { months: [], error: error.message }; }
  }, [view, scopedRows]);
  const data = useMemo(() => buildManishView({ rows, subInvoices: workspace.data?.subInvoices,
    monthDescs: period.months, types: view.types, query, isActualMonth: isActualInvoiceMonth }), [rows, workspace.data, period.months, view.types, query]);
  const years = useMemo(() => manishAvailableYears(rows, THIS_YEAR), [rows]);
  const detail = workspace.phase === "ready" ? invoiceDetail(data, selection) : null;
  useEffect(() => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(view)); } catch { /* Preferences are optional. */ } }, [view]);
  useEffect(() => { if (workspace.phase !== "ready") setSelection(null); }, [workspace.phase]);
  const updateView = patch => { setSelection(null); setView(v => ({ ...v, ...patch })); };
  const selectType = type => {
    const types = view.types.includes(type) ? view.types.filter(t => t !== type) : INVOICE_TYPES.filter(t => view.types.includes(t) || t === type);
    if (types.length) updateView({ types });
  };
  const exportExcel = async () => {
    setExportState({ pending: true, error: "" });
    try {
      const range = period.months.length ? `${period.months[0].label} – ${period.months.at(-1).label}` : "";
      const title = `Invoice export · ${range} · ${view.types.join(" · ")} · sorted by project number`;
      const exportedAt = new Date().toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });
      const payload = view.mode === "years" ? { sheets: [...new Set(period.months.map(m => m.year))].map(year => {
        const indices = period.months.flatMap((m, i) => m.year === year ? [i] : []);
        return { ...data, name: String(year), title: `Invoice export · ${year} · ${view.types.join(" · ")} · sorted by project number`, exportedAt,
          monthTitles: indices.map(i => data.monthTitles[i]), rows: data.rows.map(r => ({ ...r, months: indices.map(i => r.months[i]) })) };
      }) } : { ...data, title, exportedAt };
      await exportManishWorkbook(payload, `Manish_invoices_${view.types.join("_")}_${new Date().toISOString().slice(0, 10)}.xlsx`);
      setExportState({ pending: false, error: "" });
    } catch (error) { setExportState({ pending: false, error: error.message || "Could not export the workbook." }); }
  };

  return <div className="mi-app">
    <header className="mi-header">
      <a className="mi-brand" href={import.meta.env.MODE === "manish" ? "/" : "/manish/"}><img src="/manish-icon.svg" alt="" width="34" height="34"/><span>Manish Invoices<small>MSMM Engineering</small></span></a>
      <div className="mi-header-actions">
        {workspace.refreshedAt && <span className="mi-refresh-time">Refreshed {timeText(workspace.refreshedAt)}</span>}
        {workspace.phase === "ready" && <button className="mi-button" onClick={workspace.refresh} disabled={workspace.refreshing}><Icon name="refresh" size={15}/>{workspace.refreshing ? "Refreshing…" : "Refresh"}</button>}
        <InstallApp/>
        {(workspace.user || workspace.phase === "denied") && <button type="button" className="mi-icon-button" onClick={workspace.logout} title="Sign out" aria-label="Sign out"><Icon name="logout" size={17}/></button>}
      </div>
    </header>
    {workspace.phase === "anon" ? <Login onLogin={workspace.login} error={workspace.error}/> : workspace.phase === "ready" ? <>
      <section className="mi-controls" aria-label="Invoice view controls">
        <div className="mi-toolbar">
          <label className="mi-period-control">Period<select value={view.mode} onChange={e => updateView({ mode: e.target.value })}>
            <option value="rolling">Rolling window</option><option value="years">Selected years</option><option value="custom">Custom range</option><option value="all">All dated data</option>
          </select></label>
          <fieldset className="mi-types"><legend>Type</legend>{INVOICE_TYPES.map(type => <label key={type} data-selected={view.types.includes(type)}>
            <input type="checkbox" checked={view.types.includes(type)} onChange={() => selectType(type)} disabled={view.types.length === 1 && view.types[0] === type}/>{type}
          </label>)}</fieldset>
          <label className="mi-search"><Icon name="search" size={16}/><span className="sr-only">Search projects or invoice numbers</span>
            <input type="search" placeholder="Project or invoice number" value={query} onChange={e => { setSelection(null); setQuery(e.target.value); }}/>
          </label>
          <div className="mi-export-actions"><button className="mi-button" onClick={exportExcel} disabled={!data.rows.length || !period.months.length || exportState.pending}><Icon name="export" size={15}/>{exportState.pending ? "Exporting…" : "Excel"}</button>
            <button className="mi-button" onClick={() => window.print()} disabled={!data.rows.length || !period.months.length}><Icon name="file" size={15}/>Print</button></div>
        </div>
        <div className="mi-toolbar mi-period-details">
          {view.mode === "rolling" && <div className="mi-window-controls"><button className="mi-icon-button" aria-label="Previous month" onClick={() => updateView({ windowStart: view.windowStart - 1 })}><Icon name="chevronLeft" size={16}/></button>
            <span>{period.months[0]?.label} – {period.months.at(-1)?.label}</span><button className="mi-icon-button" aria-label="Next month" onClick={() => updateView({ windowStart: view.windowStart + 1 })}><Icon name="chevronRight" size={16}/></button>
            <button className="mi-text-button" onClick={() => updateView({ windowStart: defaultWindowStartAbs() })}>Today</button></div>}
          {view.mode === "years" && <fieldset className="mi-years"><legend>Years</legend>{years.map(year => <label key={year}>
            <input type="checkbox" checked={view.years.includes(year)} onChange={() => updateView({ years: view.years.includes(year) ? view.years.filter(y => y !== year) : [...view.years, year] })}/>{year}</label>)}</fieldset>}
          {view.mode === "custom" && <div className="mi-custom-range"><label>From<input type="month" min="2020-01" max="2100-12" value={view.start} onChange={e => updateView({ start: e.target.value })}/></label><label>To<input type="month" min="2020-01" max="2100-12" value={view.end} onChange={e => updateView({ end: e.target.value })}/></label></div>}
          <label className="mi-month-jump">Jump to month<select value="" onChange={e => document.getElementById(monthSectionId(Number(e.target.value)))?.scrollIntoView({ block: "start" })}>
            <option value="" disabled>Choose month</option>{period.months.map((m, i) => <option key={`${m.year}-${m.monthIdx}`} value={i}>{m.label}</option>)}</select></label>
          <span className="mi-project-count">{query ? `${data.rows.length} of ${data.totalCount}` : data.rows.length} {(query ? data.totalCount : data.rows.length) === 1 ? "project" : "projects"}{query && <button className="mi-text-button" onClick={() => setQuery("")}>Clear search</button>}</span>
        </div>
        <div className="mi-sheet-key"><div className="mi-legend" aria-label="Payment color key"><span data-status="unpaid">Red = Unpaid</span><span data-status="submitted">Yellow = Submitted</span><span data-status="paid">Green = Paid</span></div>
          <span className="mi-sheet-hint">Select an invoice or amount to view details.</span></div>
      </section>
      {!online && <div className="mi-notice" role="status">Offline. Showing the last loaded invoices; reconnect for current payments and documents.</div>}
      {workspace.error && <div className="mi-notice mi-notice-error" role="alert">Refresh failed. Showing data from {timeText(workspace.refreshedAt)}. {workspace.error}<button className="mi-text-button" onClick={workspace.refresh}>Try again</button></div>}
      {exportState.error && <div className="mi-notice mi-notice-error" role="alert">{exportState.error}</div>}
      {period.error ? <main className="mi-empty" role="alert"><h2>Check the period</h2><p>{period.error}</p></main>
        : <InvoiceSheet data={data} onOpen={(next, event) => { openerRef.current = event.currentTarget; setSelection(next); }}/>}
      {detail && <DocumentPanel key={`${selection.rowKey}:${selection.year}:${selection.monthIdx}:${selection.companyId}:${selection.scope}`} detail={detail} onClose={() => setSelection(null)} openerRef={openerRef}/>}
    </> : <main className="mi-empty">
      {workspace.phase === "signout-error" ? <><h1>Sign-out could not finish</h1><p role="alert">{workspace.error}</p><button className="mi-button" onClick={workspace.logout}>Try signing out again</button><button className="mi-text-button" onClick={workspace.resume}>Return to invoices</button></>
        : workspace.phase === "signing-out" ? <h1>Signing out…</h1>
        : workspace.phase === "denied" ? <><Icon name="lock" size={30}/><h1>Invoice access is required</h1><p>Ask a Beacon admin to enable the Invoices page for your account.</p><button className="mi-button" onClick={workspace.refresh}>Check access again</button></>
        : workspace.phase === "error" ? <><h1>Invoices could not load</h1><p role="alert">{workspace.error}</p><button className="mi-button" onClick={workspace.refresh}>Try again</button></>
          : <><Icon name="refresh" size={28}/><h1>Loading your invoices…</h1></>}
    </main>}
    <PwaUpdateToast/>
  </div>;
}
