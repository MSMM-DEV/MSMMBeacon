# Manish Invoices

An installable companion to **Print for Mark - Subs**. It shows the live invoice grid, payment status, and linked invoice documents in a compact separate window. The app keeps the name **Manish Invoices**; the user corrected the original spreadsheet reference on 2026-12-03.

## Open and install

In Beacon, select **Manish Invoices** in the top bar beside the Install button. This entry is available wherever your account has Invoice access and opens `/manish/` in its own window, sharing the current Beacon sign-in. If the browser blocks a popup, the normal link opens the same view in a new tab. The Invoice page's Print and export menu also includes the companion link.

The independent app address is [Manish Invoices](https://msmm-manish-invoices.rmehta-msmm.chatgpt.site). This Sites deployment is private to its owner and also requires the existing Beacon sign-in. Site sharing is separate from Beacon's invoice page access; both must permit a visitor.

1. Open the address in Chrome and sign in with your Beacon email and password.
2. Select **Install app**. If Chrome does not offer a prompt, use **⋮ → Cast, save, and share → Install page as app…**.
3. On macOS, right-click its Dock icon and choose **Options → Keep in Dock**. In Safari, **File → Add to Dock** is an alternative.
4. For a desktop shortcut, open `chrome://apps`, right-click **Manish Invoices**, and choose **Create shortcut**. On Windows, the installed app can also be pinned to the taskbar.

Chrome's [web app instructions](https://support.google.com/chrome/answer/9658361?hl=en) cover installation and shortcuts. The app remains usable in an ordinary browser tab.

## Use the sheet

- **Layout:** months across columns; each project followed by its sub/prime/MSMM lines. Contract, period Total, Total Billed, and Remaining use the shared Mark-Subs calculations, including amendments. Compact rows and pinned project labels keep the grid easy to scan.
- **Period:** selected full years (current year initially), rolling window, custom inclusive month range, or all dated data. Year buttons switch between grids without stacking them on screen.
- **Type:** ENG, PM, MHZ, and MHZ PM. ENG is selected initially. Active projects sort by project number, matching Mark - Subs.
- **Search:** project number/name, firm name, or recorded invoice number within the selected period. Matching a firm retains its full project group.
- **Colors:** red = unpaid, yellow = submitted/attached, green = paid. Future cells remain projections unless the project has an invoice for that month, following Mark-Subs bill-ahead rules. Each firm's color uses its own payment and file evidence.
- **Documents:** select an amount, including zero amounts with files or recorded payments. Every monthly file is individually available. The panel distinguishes **Received by MSMM**, **Paid to sub**, and JV project/prime payment status, and clearly identifies paid entries without attached files.
- **View:** the panel tries the browser's PDF preview. Use **Open in new tab** when the browser does not render embedded PDFs, including some embedded browsers.
- **Excel** exports the filtered projects and entire selected period, with one worksheet per year. **Print** includes all selected year grids, repeats their headers, and uses landscape layout. Billed and remaining are whole-project summaries across all years; Total sums only the months in the selected period. Enable background graphics in the browser print dialog if colors are disabled there.

This companion reads existing records. Edit amounts, payments, and attachments in Beacon. Launching or refreshing the companion does not write invoice data.

## Development and deployment

Run commands from `frontend/`:

```sh
npm run dev
# Open http://localhost:5173/manish/

npm run build
# Existing Beacon plus the /manish/ browser entry in dist/.

npm run build:manish
# Independent app at dist-manish/index.html.

npm run preview:manish
# Preview the standalone production build on port 4174.
```

Both builds use `frontend/.env.local` (or equivalent hosting variables):

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (the browser-safe public key)
- Optional `VITE_BEACON_APP_URL`: the link back to Beacon, defaulting to `https://beacon.msmm-ai.com`.
- Optional `VITE_MANISH_APP_URL`: the independent companion URL used by Beacon's **Open Manish Invoices** menu item. Without it, that menu opens the same deployment's `/manish/` preview.

No service-role or other server secret belongs in these variables. No database migration or Edge Function deployment is required.

Host `dist-manish/` as a static app on a separate HTTPS origin. It has its own manifest id `/manish-invoices`, root start URL, page title, and app icons. The existing Beacon manifest id remains `/?source=pwa`. The same-origin `/manish/` entry has a separate manifest, but an already installed Beacon can suppress its install prompt; the independent origin avoids that browser limitation.

The companion manifest link uses `crossorigin="use-credentials"` so private hosting can authorize the browser's manifest request, as described in [Add a web app manifest](https://web.dev/articles/add-manifest).

The private Sites project is `appgprj_6b11acda16b48191af8cce54217c8019`. Its hosting checkout contains `.openai/hosting.json` and a generated `dist/` snapshot of the standalone build; it is separate from this repository so Sites synchronization cannot change Beacon's Git remote. Rebuild the standalone output before publishing a new version. Preserve the Site's audience and use fresh repository credentials from Sites for source synchronization.

## Code and invariants

- `src/manish/` owns the app, lifecycle, period/search model, spreadsheet, file viewer, and installation help.
- `src/utils/mark-xlsx.js:buildInvoiceGridSheets({variant:"subs",includeInvoiceDetails:true})` supplies the companion and its Excel export. The optional metadata includes files, invoice IDs/numbers, paid dates, status, and stable project/firm identities; the standard Mark exports retain their existing shape. `manish-xlsx.js` still owns the original Print for Manish spreadsheet and shared payment colors.
- `data.js:loadBeacon({ invoiceOnly: true })` reuses the existing normalization and sub matrix, skips unrelated tables, and requires complete paginated reads for invoice dependencies. Failed file reads reject the snapshot instead of looking like missing invoices. The default Beacon loader retains its existing behavior.
- MHZ/MHZ PM project total and remainder use the JV's own invoice/status. Synthetic MSMM uses the linked ENG/PM invoice and calendar month; prefer an exact source project, with only an unambiguous number fallback. Real firms use their own company/kind/month files and paid dates. A missing base year has empty MSMM metadata.
- Open details use a stable project/type/firm key and calendar year/month. Refreshing the sheet must never switch an open PDF because a month was inserted or firms were reordered.
- The app checks `createAccess(...).canTab("invoice")` before reading invoices. Account changes and sign-out invalidate in-flight data and document requests. A same-account refresh failure retains the last successful data with a stale-data message; first loads fail closed.
- Service-worker rules retain NetworkFirst navigation, no precached HTML/NavigationRoute, and NetworkOnly Supabase/storage traffic. Use the existing PWA update lifecycle.

## Verification

```sh
node --test frontend/tests/*.test.mjs
node frontend/scripts/test_manish_xlsx.mjs
node frontend/scripts/test_invoice_perspectives.mjs
```

Companion tests cover Mark-Subs amounts/summaries/amendments, independent JV/MSMM files, paid-without-file records, zero-amount document access, bill-ahead colors, stable selections, pagination failures, account-switch and sign-out races, offline refresh, and repeated print headers. Browser checks use a signed-in, read-only live preview.
