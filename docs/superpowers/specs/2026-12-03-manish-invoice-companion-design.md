# Manish Invoices companion

Date: 2026-12-03
Status: Execution authorized by the user's “Lets execute it” on 2026-12-03.

**Reference corrected by the user later on 2026-12-03:** Manish Invoices means **Print for Mark - Subs**, with a more compact UI and the same payment/document viewer features. The original stacked-month design below is historical. The current requirements are in `PLAN.md` and `docs/manish-invoices.md`: shared Mark-Subs year grids, months across columns, firms under projects, contract/billed/remaining summaries including amendments, tighter controls/rows, pinned labels, and year navigation. Retain the existing app name, Beacon launcher, access/auth/install behavior, and exact monthly firm invoice identity. Original Print for Manish remains a separate export.

## Intent

Provide a small, separately launchable invoice app that Manish can pin to a desktop or Dock. Its working surface should look like the existing **Print for Manish** export, with enough interface structure to navigate it, see payment status, identify attached invoices, and open those invoices.

The user specified the export as the visual reference. This is a spreadsheet view with a toolbar, rather than a new dashboard layout. The first version is a viewing app; payment and amount editing are not part of the request.

## Existing behavior and constraints

- `frontend/src/utils/manish-xlsx.js` owns the export's calculations and presentation. It stacks monthly sections, sorts projects by project number, left-aligns text and money, and shows Project No., Project Name, Invoice No., Total Invoice, MSMM, then Sub N Name / Sub N Amount pairs. There are at least three sub pairs, expanding when necessary.
- `App.jsx:handleExportManish` includes every **active** project of the requested invoice types. ENG is the Invoice page's initial type. The supported types are ENG, PM, MHZ, and MHZ PM; types and linked perspectives must keep their existing meaning.
- Total Invoice is MSMM plus the sub amounts. Linked MHZ / MHZ PM views resolve MSMM amounts, invoice numbers, payment flags, and prime attachment status from their ENG / PM sibling. The companion must use the same resolution for its document links.
- Actual-month fills are red `#FF0000` for an amount without a document or paid flag, yellow `#FFFF00` for a linked invoice document, and green `#92D050` for paid. Future projections remain uncolored. Paid takes precedence over an attachment, including a paid entry without an attachment. Blank and zero values keep the existing export treatment.
- Supabase `beacon_v2` is the only live schema. Monthly prime documents are in `prime_invoice_files`; sub documents are in `sub_invoice_files`; payment flags already exist. `invoice_party_files` contains project documents and is a different attachment scope.
- `data.js` owns Supabase and storage access. Existing `mergeInvoiceYears`, invoice adapters, perspective helpers, actual-month settings, and signed-file URL helper are reusable.
- The main app already has Supabase authentication, interface access rules, and a PWA update system. Production is hosted on Vercel. There is no local Supabase stack.
- The current checkout includes unrelated changes, including changes in `data.js`. Preserve them and keep this feature's edits identifiable.

## Approaches

| Approach | Tradeoff | Decision |
| --- | --- | --- |
| Dedicated installable web app, deployed at its own origin, sharing Beacon source and Supabase | A reliable separate app identity across desktop browsers; uses the same credentials but requires signing in on the new origin; needs a small additional hosting setup | Recommended builder choice |
| A second PWA nested under the existing Beacon origin | Shares the current sign-in and hosting, but an installed Beacon app can suppress installation prompts or capture companion links | Provide a browser preview route; do not rely on this alone for final desktop installation |
| A native desktop wrapper such as Electron | Adds installers, platform packaging, and an update channel without any requested native capability | Not selected |

These are proposed implementation choices, not additional preferences supplied by the user. The user has left the particular platform open.

Chrome documents the nested-app limitation in [Build multiple Progressive Web Apps on the same domain](https://web.dev/articles/building-multiple-pwas-on-the-same-domain). The proposed separate origin addresses the user's requirement for a separate application without depending on that workaround.

## Screen

```text
Manish Invoices                               Refreshed 10:42 AM   Refresh   Install

Period [Rolling window v]   Type [ENG v]   Search projects or invoice numbers
Jump to month [December 2026 v]                            Export Excel   Print

Red = Unpaid     Yellow = Submitted     Green = Paid

DECEMBER 2026
Project No. | Project Name | Invoice No. | Total Invoice | MSMM | Sub 1 Name | Sub 1 Amount | ...
...the export's project order, amounts, blank cells, and status colors...

JANUARY 2027
...same columns, uncolored projection cells...
```

- Use a restrained white sheet with black text, the export's three signal colors, and subtle gray toolbar borders. The sheet stays light even if Beacon's general appearance is dark, so its reference colors remain recognizable.
- Use Aptos Narrow when available, with a narrow system sans fallback for sheet cells; compact system sans for controls. Amounts retain cents and are left-aligned, as in the export.
- Keep monthly sections stacked vertically. Use sticky controls and column headers, and preserve table column alignment across months. A narrow screen scrolls the sheet horizontally; controls wrap, and document details use a full-width dialog.
- Keep project names readable with sensible column widths. Do not replace the sheet with project cards or additional summary charts.
- An unobtrusive document indicator/count sits inside the existing Invoice No., MSMM, or sub-amount cell. It does not require an extra table column. Clicking the invoice number or a populated amount/status cell opens details for that exact project, month, and party, including paid records without files. Navigation must not depend on a document having an invoice number. When files exist, immediately select the first file for preview; all others remain available in the file list.
- Preserve all three empty sub pairs when there are fewer subs, matching the workbook. The table includes every active project of the chosen types, including Sub-role and subless projects, even in months with no amounts.

## Navigation and filtering

- Default to ENG and the existing rolling-window calculation. Keep the companion's view preferences separate from the main Invoice page's preferences.
- Period modes mirror the export: rolling window, full selected year(s), a custom inclusive month range, and all dated data. A month jump scrolls to a section without changing the scope.
- Allow any nonempty selection of ENG / PM / MHZ / MHZ PM. Preserve project-number sorting and show a small type marker when several types would make rows ambiguous.
- Search filters projects by number/name or invoice number. Label the resulting project count and offer Clear search. Do not hide a project merely because it lacks an invoice document.
- Excel uses `exportManishWorkbook` over the companion's visible project/period scope. Browser printing hides controls and document affordances, keeps the sheet's columns and colors where the browser supports printing backgrounds, and repeats table headers.
- Add **Open Manish Invoices** beside the existing Invoice export actions. Keep **Print for Manish** as the existing workbook download.

## Invoice and payment details

Opening a cell presents a keyboard-accessible detail sheet/dialog with the project, type, month, party, amount, recorded invoice number, payment state, and every monthly invoice file for that party. Each file has its stored name and a View action. Multiple files stay individually accessible.

- Distinguish money **received by MSMM** from money **paid to a sub**. Total and MSMM share the same prime paid flag; do not imply that both are separate receipts. There is no partial-payment model to invent.
- Preserve Submitted as the established export label for an attached-but-unpaid invoice. State that the document is attached; do not infer a submission date or payment date absent from the data.
- If a sub payment date exists, display it. Prime records do not currently provide a payment timestamp; omit the date rather than manufacturing one.
- A paid record with no file says **No invoice attached** while retaining its paid state. A recorded invoice number alone does not create a file link.
- Future month cells remain projections in the table; details label the period as Projection and can still show any explicitly recorded files/payment evidence.
- Resolve the actual month's prime files from the same base perspective row that supplies the displayed invoice number and payment flag. Resolve real sub files from the correct company/kind/year/month entry. Do not substitute another year's attachment or a project-level agreement.
- View obtains a fresh short-lived signed URL through `data.js`. Preview PDFs in the detail view if supported, with Open in new tab as a fallback. Use a gesture-safe opening flow and clear loading/error/retry states. Do not put signed URLs in local storage or exports.
- Project-level party documents may be listed separately as Project documents if exposed; they never make a month's invoice count or Submitted status change.

## App structure, data, and access

- Add a standalone React entry with its own HTML, page title, icon, and web app manifest. A browser route such as `/manish/` makes it reviewable within the existing frontend. The installable deployment serves this entry as its home page at a separate origin.
- The standalone build uses the same source modules and browser-safe Supabase environment variables. No copied database, new schema, database migration, or new server function is needed.
- Reuse the export's pure shaping/calculation helpers. Extend that shared model with stable row identity and attachment metadata where necessary; the companion must not reimplement the monetary/perspective rules. Preserve the existing workbook output.
- Add invoice-focused reads in `data.js`, reusing shared normalization. Required invoice/file query failures surface as errors rather than silently becoming missing attachments or unpaid statuses. The builder may choose the smallest safe extraction of existing loader shaping into shared functions.
- Reuse Supabase authentication and Beacon account resolution. The same-origin preview can share a browser session; a separate-origin installation uses the same credentials and its own session. Sign-out clears invoice/document state.
- Require `createAccess(...).canTab('invoice')`, including restricted-user and fail-closed access behavior. Recheck access on window focus. This follows the existing interface access model; it is not a new data-security boundary or admin-only page.
- Load current data on launch, on window focus/return, on reconnect, on Refresh, and at a modest interval while visible (proposed: 60 seconds). Guard against overlapping requests and late responses after sign-out. Show the last successful refresh; retain stale data with an explicit error if a later refresh fails.
- Reuse the existing update lifecycle while keeping each deployed origin's shell and manifest correct. Database and signed-document traffic remain NetworkOnly. An offline shell must show offline/unavailable data honestly.
- The builder can settle file/component boundaries, icon artwork, exact toolbar spacing, refresh scheduling details, and the simplest Vite/Vercel configuration for the second deployment.

## Installation and delivery

- Use a distinct manifest id, name **Manish Invoices**, short name **Manish**, standalone display mode, and 192/512 icons. The dedicated deployment's start URL opens the sheet directly.
- Install offers Chrome's native prompt when available, otherwise specific browser instructions. Document how to create a desktop shortcut or keep the app in the macOS Dock. Chrome supports desktop shortcuts for installed apps: [Use web apps](https://support.google.com/chrome/answer/9658361?hl=en).
- A normal browser URL remains usable without installation. Installing Beacon separately must not change the companion's launch destination.
- Implement and review locally first. Production installation requires deploying the companion to its own HTTPS origin; reuse available hosting authorization, otherwise hand over a ready deployment and identify the precise hosting action still needed. Do not present the local preview as an installed production app.

## Acceptance checks

1. At the same time/type/period scope, the companion matches `buildManishExportData` project numbers, names, order, amounts, total calculation, sub ordering, blank treatment, and actual/projection colors.
2. Cover all four types, both linked perspective pairs, projects without subs, source-less rows, duplicate project numbers across types, and cross-year windows.
3. Files and payment flags resolve to the displayed month's exact party; test multiple files, paid without file, file without number, number without file, and no attachments. Test required attachment read failures.
4. Existing Manish export tests and perspective tests pass; production builds for Beacon and the standalone entry succeed. Check generated manifests, start URLs, caching, and entry routing.
5. Browser-check wide and narrow layouts, keyboard operation, period/type/search controls, file view/error behavior, login, access denial, refresh, and sign-out. Use synthetic data for mutation checks; the live database must not be altered for this viewing feature.
6. Verify that the deployed standalone app can be installed alongside Beacon and launches directly into this sheet, then provide its working URL and installation instructions. Clearly distinguish any hosting or installation step that still needs the user's action.

## Review status

The platform, view-only scope, default ENG selection, and light spreadsheet surface are builder choices. The user requested execution after these choices were described. The builder check identified reachability of fileless payment records; populated amount/status cells will open their details too. The independent hosted app may use Sites hosting rather than a second Vercel project; the same source and installability requirements apply.
