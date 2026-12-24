# Payload production runtime

After `verify` passes on a `master` push, CI builds the image from `Dockerfile.build` and publishes it as `ghcr.io/itakello/mstefan-dev:<commit>`. Pull request runs never get a package-write token, so pull request commits have no published image and PR previews built from the root `Dockerfile` cannot deploy until previews get their own trusted publication path. The root `Dockerfile` is what native Git deployments in Openship build: it only pulls the published image for the commit being deployed, because the full build needs more memory than the deploy host admits. A commit without a published image therefore cannot be deployed; build locally with `docker build -f Dockerfile.build .`. Run one instance with container port 3000 behind the existing loopback-bound deployment route. The public `mstefan.dev` domains use the existing edge configuration; administration and previews remain private. Keep those domains and the persistent volume attached when redeploying the existing project.

For the private deployment set `SITE_DEPLOYMENT=private`. Without that explicit setting, production requires a validated Payload portfolio and fails closed. Provide `PAYLOAD_SECRET` from the approved secret store (at least 32 characters), and mount persistent storage writable by UID 1000 at `/data`. Keep the same secret across restarts. The volume contains `.payload-local.db`, `.payload-media/`, and `.payload-documents/`; back up and restore them together using a SQLite-consistent database copy. Do not mount the running preview's volume into this runtime.

Do not copy `VERCEL` or `VERCEL_ENV` into the self-hosted runtime. Vercel deployment markers retain their existing precedence; the private flag does not relax publication checks for a Vercel production deployment.

Use Openship’s `loopback-port` routing strategy so deployment stops the old runtime before starting its replacement. `container-ip` can overlap two containers on the same SQLite volume and must not be used for automatic deployment. Verify the native edge and retained-image restore plan before enabling automatic deployments. Application rollback does not reverse database migrations; only deploy migrations compatible with the retained image, or restore a verified database/upload backup during a controlled outage.

The container runs committed migrations before starting Next.js in production mode. New databases initialize bilingual page copy; existing published content and drafts are preserved. Projects and Stack are published from Payload. Import and verify the portfolio on an isolated copy before switching a public runtime to this revision. Preserve a matching database/uploads backup and previous image for recovery. GitHub may supply suggestions for editorial review.

For a copy of the existing development preview, stop the target runtime, verify a recoverable backup, and run `pnpm migrate:baseline-preview` once in the production image with the copied volume and secret. This compares all table columns, indexes and foreign keys against a freshly migrated temporary database, rejects schema drift, and only records matching migration history. Then start normally. Never use the interactive development-schema migration prompt against the original preview database.

The admin Publish button publishes only the active language by default; the secondary all-languages action remains explicit. The Career global owns work and education entries, their branch names, descriptions, optional dates, newest-first display order, graph colors, and optional photos and PDF documents; its drafts use the same publishing workflow. Experience shows the selected entry’s role and dates even if it has no story or documents. An experience photo appears when the entry has a written summary or a published document. The Experience photo is shared across languages. Anonymous requests may access only photos visible through published Experience or Career entries with a summary or document, and PDFs referenced by published Career content, in either language. PDFs do not require a written summary. Uploaded or replaced draft-only photos and PDFs remain available only to authenticated editors.

Administration, Payload APIs, and draft previews are available through the loopback-bound application port or its private SSH tunnel. With `SITE_DEPLOYMENT=private`, the exact tailnet Serve Host `itakello-server.tailacf6a7.ts.net:10000` is also accepted. That route must remain tailnet-only and have no public Openship endpoint. The Openship public reverse proxy must preserve Host and overwrite X-Real-IP on every request; any X-Real-IP denies private access even when Host claims the loopback or tailnet address. X-Forwarded-Host does not grant access. Public media and document file requests discard CMS credentials and use `Cache-Control: public, max-age=86400`, so browsers and Cloudflare may keep serving an unpublished file for up to a day. The contact endpoint, signed webhook POST handlers, and published media and document file GET/HEAD requests are exposed under `/api`.

The production editor uses the registered Mac loopback tunnel at `http://127.0.0.1:3102/admin`. Start it with `ssh -N -F ~/.ssh/config.local -L 127.0.0.1:3102:127.0.0.1:20001 mstefan-cms`. The CMS-only account uses the existing 1Password-held SSH key and permits local forwarding only to server `127.0.0.1:20001`; shell sessions, remote forwarding, passwords, and agent forwarding are disabled. Its host policy is `/etc/ssh/sshd_config.d/70-mstefan-cms.conf`. Verify the actual production port mapping before reconnecting after deployment or rollback, using Infra’s service and port registry.

Use the [manual backup procedure](BACKUP.md) while all writers are stopped. Verify a restored copy in an isolated volume before relying on the archive for recovery; same-host archives do not protect against host loss.

Payload's email adapter remains disabled, so password-reset links are never written to application logs. Account recovery uses the existing authenticated admin recovery procedure.

## Contact form

Home submits to the public `POST /api/contact` route. The route sends plain text from `contact@mstefan.dev` to `me@mstefan.dev` through Cloudflare Email Service and uses the visitor's email as Reply-To. Configure the sending domain and recipient with Cloudflare, then provide `CONTACT_CF_ACCOUNT_ID` and a server-only `CONTACT_CF_TOKEN` scoped to Email Sending on that account. Configure these in the production runtime. The form reports a delivery error when the provider is unavailable or credentials are missing.

The route accepts the two public site origins and caps send attempts at ten per minute per process. The app does not persist contact submissions. The offline visual fixture captures a test email locally and never contacts Cloudflare. Verify actual inbox receipt before approving the production rollout.

## Website analytics

Set `POSTHOG_PROJECT_TOKEN` in the runtime environment to enable PostHog page views on the public `mstefan.dev` and `www.mstefan.dev` localized routes and `page_not_found` counts on visitor 404 pages, including bare and unsupported-locale links. Missing-page events contain only a fixed locale-specific 404 marker and required cookieless ingestion fields, never the missing path or referrer. The token is passed from the dynamic public layout and 404 renderer, so changing it requires a runtime restart rather than an image rebuild. Enable stateless Cookieless server hash mode in the EU PostHog project before deployment. Without the token, analytics stays disabled.

Error tracking uses Sentry (organization `mstefan`, project `mstefan-dev`). The same image runs in every environment, so set `SENTRY_DSN` and `SENTRY_ENVIRONMENT` together as runtime variables on each Openship project; without the DSN nothing is sent, and without the environment events are labelled `production`. Changing them needs a restart, not a rebuild. The release is the commit the image was built from. CI uploads source maps during the image build with the `SENTRY_AUTH_TOKEN` repository secret (`org:ci` scope), passed as a build secret so it never enters a layer, and removes the maps from the image; builds without the secret keep minified stack traces. Only errors are captured: tracing and session replay are off. Events carry no client IP address, cookies, request bodies or local variables. The CMS admin pages report server errors only.

Analytics respects Do Not Track, excludes previews and private hosts, and removes query strings, fragments, campaign parameters, and referrer paths before delivery. It uses no analytics cookies or browser storage, person profiles, interaction autocapture, or session recordings. [Cookieless measurement](https://posthog.com/tutorials/cookieless-tracking) cannot recognize returning visitors across days and does not provide IP-based location data.

## Verification

Use Node 24 and a free registered local website port, `127.0.0.1:3000`:

- `pnpm test`
- `pnpm exec tsc --noEmit`
- `PAYLOAD_SECRET=build-only-placeholder-not-a-runtime-secret PAYLOAD_DATA_DIR=/tmp/payload-build pnpm build`
- `pnpm test:cms`

CMS tests create disposable databases and an isolated production server, block external provider fetches, exercise the actual admin Publish button, check draft/media privacy, and verify restart persistence. They require installed Playwright Chromium and never use an existing database or account.
