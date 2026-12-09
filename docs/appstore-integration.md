# App Store Connect

**Code → App Store** shows releases, customer reviews and TestFlight builds, for all
apps or one. Connect it under Settings → Integrations with a team API key: Issuer ID,
Key ID and the `.p8` file. Individual API keys (which have no Issuer ID) are not
supported.

The private key is stored in the system credential store and never returns to the
renderer. Rust signs a ten-minute ES256 token for each request and sends it only to
`api.appstoreconnect.apple.com`. inlark makes GET requests only; the key's role still
decides what Apple would allow, so use the least access that covers your apps.

Results are kept in memory for the session and refreshed on demand and when a view is
reopened. The view shows up to 1,000 apps, 200 versions, the latest 50 reviews and the
latest 20 builds per app.

Not included yet: replying to reviews, turning a rejection into a task, notifications,
and sales or analytics reports.
