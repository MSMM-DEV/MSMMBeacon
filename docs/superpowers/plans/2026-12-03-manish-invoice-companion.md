# Manish Invoices Implementation Plan

**Follow-up correction, 2026-12-03:** The user identified **Print for Mark - Subs** as the intended reference and requested a more compact UI. Replace the original sheet model with the shared Mark-Subs builder, retain invoice/payment viewing, add year navigation and compact pinned project/firm rows, and include contract amendments in strict invoice-only reads. Current behavior is documented in `docs/manish-invoices.md` and `PLAN.md`; the original implementation steps below record the earlier version.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Ship a separately installable, live, read-only version of Print for Manish with invoice files and payment details.

**Architecture:** Keep one calculation model for workbook and web sheet. Add an invoice-only strict read mode to the shared loader, a standalone React entry, and separate app manifests. Build the companion for an independent HTTPS origin and publish it privately with Sites if available.

**Tech Stack:** Existing React 18, Vite 5, Supabase JS, Radix Dialog, ExcelJS, vite-plugin-pwa; no new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-manish-invoice-companion-design.md`

## Global Constraints

- All database access uses `data.js` and the live `beacon_v2` schema; no database writes or migrations.
- Preserve unrelated checkout changes. Work on `codex/manish-invoice-companion` in the suitable existing checkout.
- Preserve the workbook's columns, money calculation, per-perspective metadata, project-number order, and red/yellow/green actual-month fills. Keep projections uncolored.
- The companion uses Beacon credentials and requires access to `tab.invoice`; file-read failures cannot masquerade as missing files.
- Keep database/document requests NetworkOnly. Use fresh signed URLs and clear document state on sign-out/access denial.

## Review Focus

- Linked MHZ views must open ENG/PM source documents for the same year/month, including when base types are filtered out.
- Paid-without-file and file-without-number records must remain reachable by keyboard.
- Refresh/access/sign-out races must not disclose stale invoice data or reopen closed documents.
- Existing Beacon PWA identity must survive, and the independent build must start on its own invoice page.
- Long/wide sheets and large date ranges must remain navigable without truncating invoice filenames or introducing nested vertical scrolling.

---

### Task 1: Shared invoice view model

**Files:** Modify `frontend/src/utils/manish-xlsx.js`; create `frontend/src/manish/model.js`, `frontend/tests/manish-companion.test.mjs`.

**Interfaces:** `buildManishExportData` retains its return shape and gains stable identity plus monthly `primeFiles`, invoice-row IDs, sub company IDs/files/paidAt. Export `manishPaymentStatus({paid,hasFile,amount,isActual})`; `buildManishView({rows,subInvoices,monthDescs,types,query,isActualMonth})` returns the shared data with filtered/sorted rows; `manishPeriodMonths(options, rows, now)` resolves inclusive period scopes without importing browser data code.

- [x] Write tests with hand-calculated fixtures for linked MHZ/PM values and files, all types, blank/zero statuses, projection colors, mixed-type identity, searches, and cross-year periods.
- [x] Run `node --test frontend/tests/manish-companion.test.mjs` and observe missing-feature failures.
- [x] Implement metadata extension and pure helpers without duplicating the export's perspective calculations.
- [x] Run companion and existing Manish/perspective tests.

### Task 2: Strict invoice reads and app lifecycle

**Files:** Modify `frontend/src/data.js`; create `frontend/src/manish/read.js`, `frontend/src/manish/use-workspace.js`, and read/lifecycle tests.

**Interfaces:** `loadBeacon({ invoiceOnly = false } = {})` retains default behavior and skips unrelated table reads in invoice mode, requiring all invoice/file/settings reads to succeed. `readInvoicePages(queryFactory, label)` fetches every page or rejects the entire snapshot; `useInvoiceWorkspace()` owns auth/access/refresh state and returns a permitted workspace plus sign-in/sign-out/refresh actions.

- [x] Write failing tests for paginated reads and failed attachment queries without partial success, plus a late response invalidated after sign-out through a small request-generation helper.
- [x] Implement strict paginated reads in invoice-only mode while reusing the existing adapters/sub matrix/merger.
- [x] Implement session restoration, access checks, 60-second visible refresh, focus/reconnect refresh, stale/error UI state, and request invalidation. All effects clean up their listeners.
- [x] Run focused read/model/access tests and existing helper suite.

### Task 3: Spreadsheet interface and document viewer

**Files:** Create `frontend/src/manish/App.jsx`, `Sheet.jsx`, `DocumentPanel.jsx`, `Install.jsx`, `main.jsx`, `frontend/src/design/pages/manish.css`; modify `frontend/src/design/index.css`, `frontend/src/App.jsx`.

**Interfaces:** `InvoiceSheet({data,monthDescs,onOpen})` renders shared rows and calls `onOpen({row,monthIndex,partyIndex})`; `DocumentPanel` re-resolves selection from current data and reads signed URLs via `data.js`. `App` composes the toolbar, auth, sheet, period/type/search state, exports, install UI, and update/offline notices.

- [x] Write failing render/action tests for sheet headers/colors, fileless paid details, filenames/counts, correct party selection, and projection cells.
- [x] Build the compact light sheet UI with sticky headers, month jump, period/type/search controls, Excel/print actions, and explicit empty/error/loading states.
- [x] Add accessible Radix document details with immediate first-file preview, all files individually selectable, retry and new-tab fallback, and no-file payment evidence.
- [x] Add Open Manish Invoices to the current print/export menu, preserving the existing export action.
- [x] Browser-check desktop/mobile and keyboard behavior with synthetic data and read-only live sign-in where available.

### Task 4: Separate app build, hosting, and delivery

**Files:** Modify `frontend/vite.config.js`, `frontend/package.json`, `frontend/vercel.json`; create `frontend/manish/index.html`, companion manifest/icons, icon generation script, installation documentation; update `README.md`, `AGENTS.md`, and ignored `CLAUDE.md` consistently.

**Interfaces:** `npm run build` builds Beacon plus `/manish/` preview; `npm run build:manish` builds the companion as root `index.html` in `dist-manish`, with its own manifest id/start URL/title/icons. The standalone app has its own HTTPS origin and links back to the regular Beacon origin.

- [x] Configure both entries, companion icons/manifest, routing and no-cache manifest/shell headers, preserving Beacon's manifest identity and SW rules.
- [x] Build both outputs; inspect actual HTML/manifests/SW and run the full helper suite.
- [x] Request a fresh whole-change code review; address material findings with regression tests.
- [ ] Publish the standalone static build through Sites, preserving private access and recording source provenance. Keep hosting credentials out of files/output.
- [ ] Verify the returned live URL and provide app installation/desktop/Dock instructions. If hosting or browser installation requires user action, identify the exact outstanding step truthfully.

## Execution ledger

The user requested execution. Use native execution in the current chat without additional design or plan approval rounds. Check each task here as evidence is collected; maintain runtime details in this plan's ignored execution ledger. Commit only task-owned files/hunks if committing; never stage unrelated `data.js` or Edge Function changes.
