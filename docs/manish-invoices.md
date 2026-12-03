# Manish Invoices

An installable companion to **Print for Manish**. It shows the live monthly invoice sheet, payment status, and linked invoice documents in a separate window.

## Open and install

In Beacon, select **Manish Invoices** in the top bar beside the Install button. This entry is available wherever your account has Invoice access and opens `/manish/` in its own window, sharing the current Beacon sign-in. If the browser blocks a popup, the normal link opens the same view in a new tab. The Invoice page's Print and export menu also includes the companion link.

The independent app address is [Manish Invoices](https://msmm-manish-invoices.rmehta-msmm.chatgpt.site). This Sites deployment is private to its owner and also requires the existing Beacon sign-in. Site sharing is separate from Beacon's invoice page access; both must permit a visitor.

1. Open the address in Chrome and sign in with your Beacon email and password.
2. Select **Install app**. If Chrome does not offer a prompt, use **⋮ → Cast, save, and share → Install page as app…**.
3. On macOS, right-click its Dock icon and choose **Options → Keep in Dock**. In Safari, **File → Add to Dock** is an alternative.
4. For a desktop shortcut, open `chrome://apps`, right-click **Manish Invoices**, and choose **Create shortcut**. On Windows, the installed app can also be pinned to the taskbar.

Chrome's [web app instructions](https://support.google.com/chrome/answer/9658361?hl=en) cover installation and shortcuts. The app remains usable in an ordinary browser tab.

## Use the sheet

- **Period:** rolling window, selected full years, custom inclusive month range, or all dated data.
- **Type:** ENG, PM, MHZ, and MHZ PM. ENG is selected initially. The view includes active invoice projects and sorts by project number, matching Print for Manish.
- **Search:** project number, project name, or a recorded invoice number within the displayed period. **Jump to month** scrolls to that month.
- **Colors:** red = unpaid, yellow = submitted/attached, green = paid. A future projection keeps its uncolored appearance, even when a payment or file has already been recorded.
- **Documents:** select an invoice number or amount. Every monthly file is individually available. The panel distinguishes **Received by MSMM** from **Paid to sub** and clearly identifies paid entries without attached files.
- **View:** the panel tries the browser's PDF preview. Use **Open in new tab** when the browser does not render embedded PDFs, including some embedded browsers.
- **Excel** exports the visible projects and period. Selected full years produce one worksheet per year. **Print** uses the same monthly table, repeats its headers, and uses landscape layout. Enable background graphics in the browser print dialog if colors are disabled there.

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
- `src/utils/manish-xlsx.js` is the shared calculation and status model for both the sheet and Excel. Monthly metadata now includes file records, year/month, payment information, and stable project/party identities.
- `data.js:loadBeacon({ invoiceOnly: true })` reuses the existing normalization and sub matrix, skips unrelated tables, and requires complete paginated reads for invoice dependencies. Failed file reads reject the snapshot instead of looking like missing invoices. The default Beacon loader retains its existing behavior.
- MHZ/MHZ PM metadata resolves from the same ENG/PM row and calendar month as its displayed amount. Prefer an exact source project; number fallback requires an unambiguous legacy relationship. A missing base year has empty metadata.
- Open details use project identity, year/month, and company ID. Refreshing the sheet must never switch an open PDF because a month was inserted or subs were reordered.
- The app checks `createAccess(...).canTab("invoice")` before reading invoices. Account changes and sign-out invalidate in-flight data and document requests. A same-account refresh failure retains the last successful data with a stale-data message; first loads fail closed.
- Service-worker rules retain NetworkFirst navigation, no precached HTML/NavigationRoute, and NetworkOnly Supabase/storage traffic. Use the existing PWA update lifecycle.

## Verification

```sh
node --test frontend/tests/*.test.mjs
node frontend/scripts/test_manish_xlsx.mjs
node frontend/scripts/test_invoice_perspectives.mjs
```

Companion tests cover exact document/perspective selection, missing base years, paid-without-file records, projection appearance, stable selections, pagination failures, account-switch and sign-out races, offline refresh, and repeated print headers. Browser checks use an isolated sample-data harness plus a signed-in, read-only live preview.
