# Startpage agency workspace

The Startpage at `https://start.omeryigitler.com` remains the entry point. Its
Taurus standby, command bar, folders, notes and History workspace are retained.
The Agency module opens `/#agency/overview`; individual sections use the same hash
route. Direct legacy admin visits open this workspace after Gateway verification.

## Integration

The workspace UI is English and shares the Startpage Taurus typography (Manrope, Syncopate and JetBrains Mono), black surfaces and #FFD700 accent. Dropdowns, checkboxes, number fields and confirmation/input dialogs have custom styling and keyboard behavior.

Sales, Studio and AI controls use the existing `/api/agent` function's `studio-*`
actions. They reuse the secure host-only Gateway session cookie. The API checks
revocation and both `admin === true` and `role === 'admin'`, applies an exact
Startpage/portfolio Origin allowlist, and allows credentialed CORS only from the
production Startpage. Cookie-authenticated writes without Origin are rejected.
No provider keys or identity tokens are returned to the browser.

Projects, Clients, Proposals, Inbox and the original world/globe screen
retain their existing admin modules inside a single lazy authenticated iframe.
Only the production Startpage and the same origin are allowed by `frame-ancestors`.
The navigation bridge verifies the referring origin, sender origin and source
window. It handles readiness, section navigation, pricing handoff and date selection. It waits
for the admin claim check before signaling readiness. An expired session offers
a top-level Gateway renewal with a return to the selected section.

## Agency records and execution

`studio_prospects`, `studio_jobs`, `studio_audit`, `studio_config`, and bounded
AI accounting collections are server-only under the existing default-deny rules.
Domain deduplication retains the prospect's sales stage. Contacted requires
explicit confirmation of manual contact. Job submission is idempotent and jobs
remain paused until an execution service exists. No research, code generation, deployment, outbound contact, or paid-model execution is automated by this change.

AI controls apply to existing daily chat, classification and Telegram model calls.
Missing or expired verified-free provider configuration blocks external models;
deterministic admin tools keep working. FREE/HYBRID does not activate paid usage.
Settings and API responses never include a provider key. Existing environment
values, Passkeys, Telegram credentials and Firebase rules are unchanged.

Preview Studio access/execution remains blocked unless an isolated backend has
been explicitly configured. Production Startpage is the only cross-origin host;
preview domains are intentionally not added to the trust boundary.

## Validation

- 89 backend/security tests pass, including spoofed navigation, strict admin
  claims, revoked sessions, CORS, free-only accounting and idempotent CRM writes.
- Portfolio `npm run quality` and Startpage production build pass.
- 104 public built files match the current main baseline byte for byte; pricing module output and admin-only integration assets are excluded.
- Credential pattern scans return no findings in either project's frontend.
- The independent Vite pricing module was verified in the managed browser: English calculator, custom market dropdown, price recalculation, proposal preview and custom confirmation dialog. Real authenticated save and device Passkey tests are not claimed. The Next.js shell still cannot run through the managed preview launcher.

Release order: portfolio backend first, then Startpage. One production release per
repository is sufficient; do not redeploy separately after an automatic Git build.

## Independent Pricing module and incoming leads

`/tools/pricing/index.html?plugin=agency` is a self-contained versioned module;
its compiled CSS, shared controls and JavaScript are bundled without a Tailwind
CDN or environment-key injection. `/pricing-tool/dist/` remains a compatibility
path for existing PDF jobs. Both paths explicitly allow the Startpage as a frame
ancestor, fixing the nested SAMEORIGIN failure. The Startpage embeds Pricing
directly, separate from the operations module. Pricing settings and proposal
saves use authenticated `studio-pricing-*` API actions. The server validates
rates and recomputes totals rather than trusting browser-supplied prices.
English interface language is independent of the selected TR/MT market.

The former `/admin` and `/admin.html` addresses redirect at the routing layer to
Startpage. The private compatibility runtime is served through authenticated
`/workspace.html`; it is an internal module, not a second admin navigation UI.

Incoming requests stay in Messages until an operator reviews the source and
selects a client or explicitly creates a new one. A shared email address alone
does not identify a client. The Gateway admin confirms the preview through
`studio-lead-process`. One transaction links the message, client, project and
any existing proposal. A complete configuration still produces a priced draft
using shared rates. Requests without sufficient scope can be priced later.
Retries reopen the original project. No proposal or brief invitation is sent.

![Verified pricing UI with synthetic example data](../agency-pricing-preview.png)

Contact-derived names, email addresses and search highlights are escaped at HTML rendering boundaries before being displayed in the operations module.

## Research runner follow-up

The typed, on-demand directory/research/concept runner supersedes the paused-only
planning described above. See [the audit and operational guide](../agency-runner-audit.md)
for its exact capabilities, quotas, approval boundaries and verification limits.
The private workspace now uses one Manrope font family and shell-owned section
headings; the original public homepage typography remains unchanged.

## Collection UI consistency

Projects, Clients, Proposals and Inbox use one scoped collection layout: a 44px
status/action toolbar, matching surfaces and a 320px empty state (280px at narrow
widths). Selection actions appear only while records are selected. Filter state
uses `aria-pressed`, independent of legacy utility-class mutations. Terminal label
font rules now resolve to Manrope through the scoped `--admin-mono` variable;
scanline overlays are disabled in the embedded workspace. Public pages are unaffected.

The Startpage sidebar reuses the existing tightly cropped Taurus SVG mark, replacing
the padded raster image. Its text contrast and shared surface colors match the
collection modules. No authentication, API, pricing, pipeline, globe or Firestore
behavior was changed.

Browser QA used the actual shell, HTML, CSS, list renderers and filter functions
with isolated synthetic snapshots. All four empty layouts were measured at the
same 38px left inset, 44px toolbar and 320px empty-content height. Populated lists,
filter changes, selection counts and 390px table/card layouts were also exercised.
This does not claim a live authenticated customer-data test.

![Collection UI in isolated QA](../agency-ui-consistency.png)

## Daily work and project changes

In **Agency → Projects**, expand **Daily work & calendar**. Its read-only list uses
the same admin project snapshot as the cards. It initially includes archived
projects so ongoing support and renewal work stays visible. Its scope, task type,
responsibility and date filters work independently of the card search. The
summary counts all accessible tasks. The date counts reflect the other filters.

**Week** and **Month** use the operator's local calendar. Select a date to view its
agenda. Use **No due date** to return to undated work such as open reviews. Open a
row to see its project and the corresponding phase, checklist item, service or
support request. The calendar never creates tasks or sends reminders.

- Set or clear **Project delivery date** in **Overview** and use **Save Changes**.
  Archiving the project or completing Live Deployment hides this deadline.
- **Save Changes** also saves the Studio brief, handover, infrastructure and
  maintenance records. Record public references only. Service and maintenance
  fees have no effect on the project balance.
- Use **Save request** for each support request and **Save payment record** for
  payments. Finish or discard these edits before saving the general form or
  opening Pricing. The original maintenance follow-up stays in Maintenance.

## Navigation and date selection

A triple tap on either public header logo opens Startpage. The old Agent URL
opens the command bar without running a command. Keep the authenticated
workspace template in the server build. The separate admin-only Agent script
and iframe launcher are retired.

The authenticated Agency frame enhances date inputs only after the trusted
Startpage advertises calendar support. A one-use message port carries the
answer. The calendar receives only ISO days and required, minimum and maximum
constraints. The form rechecks validity before sending its normal input and
change events. The original controls remain usable during an independent
rollout of either site. The navigation and embedded lists remain scrollable.

## Project operations

Select an existing client or choose **Create a new client** in **New project**.
Choose the recording currency. The optional landing page, corporate, shop and
custom templates start a brief and add one project-specific launch check.
**Studio** keeps pre-launch checks separate from client handover. Use **Save
Changes** for both. If the same field changed in another session, copy your
edits and reopen the project to reconcile the two versions.

**Reminders** shows overdue work, today's work and the next seven days across
the accessible projects, including archived projects with active obligations.
It only filters the existing queue. **Timeline** combines recorded workflow,
review, support, finance and project events. Undated legacy receipts have no
invented timestamp.

Under **Financials**, enter a payment amount to add to the previous total or
edit the cumulative total directly. Save the difference as a deposit, interim
payment, final payment or correction. Use **Correction** to reduce a total.
**Project profitability** subtracts recorded costs from the agreed fee and
receipts separately. Voiding a cost keeps its history. No charges, renewals,
currency conversions or outbound notifications run as part of these records.

**Documents** lists the twelve most recent private backups for this project.
Restoring saves the current version first and restores the title, description,
delivery date and Studio details. Client links, review history, separate support
tickets, costs and payments are kept. JSON exports contain private information
and are for offline reference only. **Trash** preserves project links and history.
Restoring a project leaves any revoked brief invitation inactive.

For local browser verification, build the admin bundle and CSS, then run
`node scripts/check-studio-daily-browser.js`. It loads the compiled script in
Chromium with synthetic projects, local controls and the project and payment
handlers backed by an in-memory fixture. External requests are blocked.
Firestore rules require separate emulator verification.

To check the shared calendar, navigation and logo shortcut, build both sites
and run `node scripts/check-taurus-calendar.js /path/to/startpage`. It serves
both builds on isolated fixture origins at 1440 and 390 px with synthetic
records, blocking external requests.
