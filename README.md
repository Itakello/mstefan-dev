## mstefan.dev — Minimal, fast portfolio

Next.js 16 App Router portfolio with TypeScript, Tailwind CSS, MDX support, and an approval-gated Payload + GitHub project catalog.

- **Live**: `https://mstefan.dev`

### Features
- **Fast, minimal UI** with dark mode toggle and a single accent color.
- **Projects** page publishes approved Payload entries only and fails closed when that source is unavailable.
- **MDX** support for content when you need it.
- **SEO ready**: Open Graph/Twitter metadata and a bilingual sitemap of published projects.
- **Utility scripts** to preview missing Payload rows and generate evidence-grounded repository proposals for review.

## Tech stack
- **Next.js 16 (App Router)**
- **TypeScript**
- **Tailwind CSS** (+ typography)
- **MDX** via `@next/mdx`
- **lucide-react** icons
- **Payload CMS** with SQLite
- **next-sitemap** for the live project sitemap

## Requirements
- Node.js 20.9+ (required by the locked Next.js version).
- pnpm 10.14.0, as pinned in `package.json`.
- Codex CLI `0.146.0` for `extract:repository-technologies`. Install the validated version with `npm install -g @openai/codex@0.146.0`, authenticate with `codex login` (or `printenv OPENAI_API_KEY | codex login --with-api-key`), then confirm both access and the supported version with `codex login status` and `codex --version`.

## Quick start
```bash
pnpm install --frozen-lockfile
pnpm dev
# open http://127.0.0.1:3000
```

## Configure and personalize
- **Site metadata**: `app/[locale]/layout.tsx` (title, description, OG images, icons).
- **Header name + nav**: `components/Header.tsx`.
- **Accent color**: `app/globals.css`
  ```css
  :root { --accent: 350 89% 56%; }
  ```
- **Home content**: `app/[locale]/page.tsx`.
- **Experience**: `app/[locale]/about/page.tsx`.
- **Contact links**: `components/Footer.tsx`.

If you fork this repo, also update the hardcoded GitHub username used for repo fetching:
- `lib/github.ts`: `export const GITHUB_USER = "Itakello"`

## Portfolio content

Set `PAYLOAD_DATA_DIR` to an absolute, private directory and supply `PAYLOAD_SECRET` from the runtime secret store. Run `pnpm migrate` before starting an existing production database. Use an isolated copy for rehearsals. Never run two writers against the production volume.

`ACTIVITY_DATA_PATH` optionally selects the Activity aggregate snapshot, defaulting to `$PAYLOAD_DATA_DIR/activity/activity.json`. The [daily infrastructure collector](https://github.com/Itakello/infra/blob/master/deploy/activity/README.md) maintains the production snapshot independently of website deployments.

Projects and Stack are authenticated Payload collections. Publish technologies before the projects referencing them. Each project has one ordered list of technologies with primary or secondary importance, shared media, and localized summaries and captions. GitHub discovery writes only to Repository Suggestions. Reviewing a suggestion does not publish a project.

For the initial import, export the two original Notion data sources in rows mode into a private JSON file with `projects` and `stack` arrays. Keep the original row URLs. Add a private `mapping` object with the reviewed Stack documents in `technologies` and a `projects` dictionary keyed by source row URL. Set each value to `null` to skip it or supply `slug`, optional `timelineDate` (YYYY-MM-DD) and `experienceBranch` and an ordered `technologies` array of `{technology, importance}` links by name. Place missing local PNG gallery assets in a private `media/` directory beside the input for upload to Payload. Review `pnpm import:portfolio /absolute/path/source.json` privately, then run it with `--apply` on a migrated, backed-up copy. Compare both locales, project visibility, technology links, galleries, and document downloads before switching the runtime. Never commit the export or its preview. See the [runtime procedure](deploy/payload-production/README.md) for staging and recovery.

## Website screenshots

Work displays static screenshots with a page selector when `Preview URLs` provides additional pages and desktop/mobile switching; visitors use the separate Visit website link to interact with a site. Targets come from approved Payload `Website URL` and `Preview URLs` values. Production images are served from `https://previews.mstefan.dev`; seed and verify that store before deploying. Private development and browser fixtures use checked-in images. Captures request dark mode (light-only sites keep their own appearance) at 1280 × 800 and 390 × 844, with English/Italian routes for mstefan.dev and The Karakal Times. Missing images show an unavailable message.

Run `pnpm exec playwright install chromium` once, then `pnpm capture:website-previews` to read published targets from `/website-previews.json`. Explicit HTTPS URL arguments capture only those pages. The default output is `public/website-previews/`; `WEBSITE_PREVIEW_OUTPUT_DIR` selects a staging directory. Capture failures preserve the previous file, remove temporary files, and fail the command. The scheduled runner rejects private TCP and UDP destinations at the firewall, including DNS rebinding destinations, except DNS to its configured resolvers and systemd upstream resolvers. Local capture additionally filters HTTP requests and disables WebSockets; its DNS check alone is not a network isolation boundary. Capture credentials are excluded from the browser process environment. If Karakal’s Vercel protection challenges automation, store its dedicated project automation credential as `KARAKAL_PREVIEW_BYPASS_SECRET` in GitHub Actions. Capture sends it as an HTTP header only to `https://www.thekarakaltimes.com` and `https://thekarakaltimes.com`, checking every redirect hop; other origins never receive it. Keep the credential in 1Password and remove its GitHub secret and revoke it in Vercel when retiring the capture integration.

`Refresh website previews` runs every Monday at 04:17 UTC when the repository variable `WEBSITE_PREVIEW_REFRESH_ENABLED` is `true`. Manual dispatch defaults to capture-only; selecting Publish uploads successful captures. The job uses bucket-scoped `WEBSITE_PREVIEW_ACCESS_KEY_ID` and `WEBSITE_PREVIEW_SECRET_ACCESS_KEY` for the dedicated `mstefan-website-previews` R2 bucket. All captures must succeed before upload starts; uploads replace the same image keys without committing binaries or deploying the website. Each image is replaced independently: an interrupted upload can leave a mix of capture dates, with prior images retained for keys not uploaded. Failed runs are visible in GitHub Actions and do not retry automatically. Capture evidence is retained for seven days.

The refresh uses no model, allows at most 100 pages per run and 2 MB per image, serializes overlapping runs, and stops after 30 minutes. Initial budget: one scheduled run plus two manual verification runs in the first week (at most 90 job minutes). Disable the repository variable or workflow to pause; capture-only dispatch remains available for diagnosis. Review failures and R2 usage after the first scheduled run before increasing these bounds. R2 storage/request charges above its free allowance are separate from GitHub Actions usage.

Every published project needs an image in `Preview images` or an approved `Website URL` with a generated screenshot. `Preview images` is an ordered list of URLs and localized captions (up to ten). Each caption is required in both languages. Images use reviewed `/work-previews/` assets, raw GitHub sources, or the owned preview store. Home uses the first image in the list, then the website screenshot if the list has no image. Work displays media in the Payload order with arrows and mobile swipe, ahead of research documents and without the website viewport switch. Missing images retain the unavailable state.

PDF resources are rendered inside Work with page navigation and selectable text. Papers retain zoom; PDF slides fit automatically. Use public PDF sources that allow cross-origin reading (CORS), such as raw GitHub files or arXiv. GitHub blob links are converted to raw content for the reader. Hosts that require sign-in, block CORS, or serve a non-PDF retain a Download PDF link when the inline preview is unavailable.

For animated slides, retain the original public `.pptx` in `Slides URL` and set `Slides preview URL` to its self-hosted HTML export. Work embeds that export with arrows and swipe; the original PowerPoint remains downloadable. Missing preview references show a download fallback. See [Presentation previews](docs/presentation-previews.md) for export and verification steps.

## GitHub suggestions

Run `pnpm sync:payload` to inspect public repository suggestions without sending them. Scheduled delivery requires the repository variable `PAYLOAD_SUGGESTIONS_URL` set to `https://www.mstefan.dev/api/webhooks/github` and the Actions secret `PAYLOAD_WEBHOOK_SECRET` matching `GITHUB_WEBHOOK_SECRET` in OpenShip. Enable it only after the new endpoint is live. The signed webhook never changes published projects. Set `GITHUB_TOKEN` to increase the GitHub request limit.

```bash
pnpm extract:repository-technologies -- --repository Itakello/mstefan-dev

# Combine exact-commit evidence with the curated public technology selection
# into a non-publishing repository/Stack/summary proposal
pnpm propose:repository-sync -- --repository Itakello/mstefan-dev
```
The repository-technology extractor compares `HEAD` with the last successfully
processed SHA before invoking Codex. It analyzes an isolated snapshot containing
only bounded text evidence exported from files tracked at that commit. Codex
runs without shell or web tools, receives the current complete manifest, and can
cite only files whose content was supplied. Deterministic code validates the
structured response, computes the actual technology diff, and writes state under the ignored
`.artifacts/repository-technologies/` directory. A failed attempt preserves the
last successful SHA and manifest so the same commit remains retryable.
Evidence manifests use schema v2: `summary` is one complete approval unit with
required nonblank `en` and `it` values. The extractor writes natural English and
technical Italian together while preserving repository, product, framework,
language, tool, and model names. Legacy v1/string-summary evidence is invalid
and is re-extracted rather than being silently converted. The bounded extractor
fails visibly instead of producing a partial manifest when an
analyzed text file exceeds 128 KiB, total text evidence exceeds 512 KiB, the
serialized evidence exceeds 768 KiB, or more than 500 files require analysis.
When it re-extracts persisted evidence, the result and state record a non-secret
`evidenceStatus` plus `reextractedBecause`. Running or failed work reports the
pending reason (`invalid-manifest` or `missing-evidence`); only a successful
run reports `invalid-reextracted` or `missing-reextracted`.

The proposal combines the validated manifest with the repository's curated
`.github/project-technologies.json` selection. It requires GitHub metadata to
explicitly identify a repository as public, non-private, non-archived, and
non-forked; rejects curated technologies without committed-file
evidence; requires both labeled `summaryProposal.value.en` and
`summaryProposal.value.it` before the proposal can be approved; and marks
generated summaries and publication as approval-blocked. It never publishes or
writes to Payload, GitHub, Stack, or another provider.

This proposal flow is intentionally manual and local: it does not commit, publish, deploy,
write to Payload, schedule itself, or receive webhooks. It uses `gpt-6.1-sol` by
default; `REPOSITORY_TECHNOLOGIES_MODEL` accepts only `gpt-6.1-sol`,
`gpt-6-luna`, or `gpt-6-astra`, all with medium reasoning. Other models are rejected.
A future hosted trigger should use the official
Codex GitHub Action or a dedicated backend so repository-controlled wrapper code
never receives the API key.

## API
- `GET /api/projects/diff` — lists GitHub repos not yet present on the site (based on curated/Payload URLs).

## Deployment

The public `mstefan.dev` site runs on Openship using the root Dockerfile and the existing persistent Payload volume. Follow the [production runtime procedure](deploy/payload-production/README.md) for routing, backups, and deployment. Successful push CI runs on `master` trigger the [guarded event deployment](deploy/event/README.md) to the existing Openship project when `MSTEFAN_EVENT_DEPLOY_ENABLED=true`. The host validates the exact commit, activation window, persistent-volume writer, and public/private route checks. Native Openship auto-deploy stays disabled so there is only one deployment source. Pause new events by setting the repository variable to `false`; use the event procedure for attended recovery.

Set `POSTHOG_PROJECT_TOKEN` in that project's production runtime environment and enable stateless Cookieless server hash mode in the EU PostHog project to activate public website analytics. See [Website analytics](deploy/payload-production/README.md#website-analytics) for collection boundaries and measurement limitations. Private runtimes do not collect analytics.

## Project structure
```text
app/                # App Router pages and routes
  [locale]/         # Localized public pages and metadata
    about/
    layout.tsx
    page.tsx
    projects/
  api/projects/diff/
  globals.css
components/         # UI components
lib/                # Payload and GitHub integration helpers
public/             # Static assets (og image, icon, sitemap index, robots)
scripts/            # Payload/GitHub automation scripts
```

## Notes
- MDX is enabled; you can add `.mdx` pages/components if desired.
- The Projects page treats Payload as publication authority; GitHub-only repositories remain unpublished until approved there.

## Documentation maintenance

The bounded Codex auto-documentation pilot is described in [`docs/automation/auto-documentation.md`](docs/automation/auto-documentation.md). It is manual-only until its draft-PR, replay, failure, and cost checks are proven.
