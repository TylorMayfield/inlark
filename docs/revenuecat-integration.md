# RevenueCat workspace

Revenue is a first-class workspace module, available with either Gmail or JMAP.
Connect RevenueCat under Settings → Integrations with a v2 secret API key or
developer API key. Developer keys can cover multiple projects; secret keys are
limited to their project. Keys belong in the OS credential store and never in
environment files, browser storage, logs, or project metadata.

Revenue opens to **All projects**, with combined USD revenue, MRR, subscription,
trial, and activity metrics, followed by a per-project breakdown. Select a project
in that table, the sidebar, or the dropdown for its individual overview and app,
product, and subscriber views. The selected scope is remembered separately from
the earlier single-project preference so existing users see the portfolio first.

Portfolio loading requests at most three project overviews at once and stops
scheduling further requests when the connection or directory changes. It sums only an explicit set
of additive metrics with matching units, periods, and USD currency. Failures and
missing metrics show partial coverage; unavailable values remain unavailable
rather than zero. Customer and user totals sum project counts and do not claim to
deduplicate people across apps.

Required read permissions:

| View             | Permission                                |
| ---------------- | ----------------------------------------- |
| Project switcher | `project_configuration:projects:read`     |
| Overview         | `charts_metrics:overview:read`            |
| Apps             | `project_configuration:apps:read`         |
| Products         | `project_configuration:products:read`     |
| Customer search  | `customer_information:customers:read`     |
| Subscriptions    | `customer_information:subscriptions:read` |

The workspace is read-only: overview metrics, app and product catalogs, exact
customer lookup, and that customer's subscriptions. Overview requests use USD;
monetary values are rendered in the response currency without converting cents.
Periods and current totals are labeled separately. Subscription access uses
`gives_access`, independently of renewal intent or status, and sandbox records
are explicitly identified. Charts, catalog editing, refunds, and entitlement
changes are outside this integration's initial scope.

`renderer/src/revenuecat` owns typed contracts, native service adaptation,
connection state, project/view preferences, pagination, and presentation.
`JmapWorkspace` supplies the service port; settings and navigation compose the
feature. Project ID and active view are stored as browser preferences.
Customer searches and subscription results are session-only.

Project directories, portfolio and individual overviews, apps, and products share
a connection-scoped query cache. Saved summaries restore before background checks
and remain readable during refreshes and failures. IndexedDB persistence is capped
at 100 entries and 5 MB, with a 24-hour expiry; credentials and customer lookup or
subscription data are never included. Updating the API key or disconnecting cancels
old requests and clears both the saved and in-memory cache.

The provider keeps project and portfolio queries active even while another workspace
is selected. They refresh every five minutes while the app is visible; stale active
queries also refresh on window focus, visibility restoration, and reconnection.
Apps, products, and customer pages refresh while their views are mounted, retaining
loaded pagination across visits. Failed portfolio requests retain previously saved
project figures with an explicit warning that totals may be out of date.

The project directory refreshes together with the view toolbar, from its sidebar
refresh button, and when the app window regains focus. It collects every project
page before replacing the directory, retaining confirmed projects during refresh
and errors. Expanding a developer key's scope therefore appears without reconnecting;
refreshing a project on a later page preserves its selected subscriber. Revoked
projects disappear after a successful complete directory refresh.

`src-tauri/src/revenuecat` owns fixed-origin, bounded HTTP; response projections;
and profile-scoped system credentials. Native commands are thin adapters. All
network operations are GETs, have connection and request deadlines, reject
redirects, encode identifiers, and sanitize failures. App responses are projected
to ID/name/platform so provider credential fields never cross IPC. Pagination
is reconstructed from the last item ID instead of following provider URLs.
Connection replacement validates project access before overwriting the saved key.
A single operation lock serializes reads and connection changes.

Tests: `vitest run tests/revenuecat.test.ts tests/revenuecat-cache.test.ts tests/revenuecat-portfolio.test.ts tests/native-mail-navigation.test.ts
tests/tauri-commands.test.ts tests/architecture.test.ts` and
`cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib revenuecat`.

References: [API authentication](https://www.revenuecat.com/docs/projects/authentication),
[overview metrics](https://www.revenuecat.com/docs/api-v2/charts-and-metrics),
[customer resources](https://www.revenuecat.com/docs/api-v2/customer/resources).

## Connection diagnostics

The native project response includes only the category of the saved credential used
for that exact request (`developer` or `project-secret`). The renderer displays it
with the complete API project count and the last successful check time. No key
value, prefix substring, or fingerprint is exposed. Missing native metadata prompts
a restart to load the updated backend. Failed checks show their error and preserve
previous results with an explicit last-success label.

A single project returned by a developer key is an API result, not evidence that
client pagination or caching is the cause. Confirm these diagnostics from the
actual native app before attributing an access problem to a frontend defect.
