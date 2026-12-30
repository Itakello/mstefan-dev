# Automatic private PR previews

Set `MSTEFAN_PRIVATE_PREVIEWS_ENABLED=true` to dispatch a build on protected
master when a same-repository PR targeting master opens, reopens or receives
a push. No label is required. The dispatcher never checks out PR code. A
read-only workflow validates the open PR and exact head before building it
without production credentials. Its artifact lasts one day. To backfill an
existing PR, run `gh workflow run private-preview-image.yml --ref master -f pr=NUMBER -f head=SHA`
with its current full commit SHA.

The host renews all healthy routes every reconciliation pass and admits one
ready image at a time in rotation. After a successful admission, a verified
queued image triggers a fresh service run after one second. Otherwise the timer
waits about 30 seconds. Each PR gets at most one admission per chain of immediate
runs, so an unstable preview waits for the next timer tick before retrying.
The seven-minute service timeout leaves room for that delay before the
ten-minute route leases expire. Each PR keeps its own private URL.
A new image load requires free space on the mounted containerd volume for its
verified OCI content and estimated snapshot allocation, up to 4 GiB, plus the
15 GiB deployment reserve and 1 GiB margin. The unpacked archive is separately
bounded to 3 GiB. Before downloading, the host briefly checks the deployment
lock and Docker queue. If busy, it waits for the next 30-second timer cycle.
The lock is released before transfer. Loads recheck actual capacity under the
deployment lock and Docker build queue lease. If contention starts during the
transfer, the host retains one
verified registry archive for up to ten minutes. The next cycle prioritizes its
PR before rotating to other candidates. A retry checks the current
publication, the archive checksum and disk capacity before loading. The host
discards stale archives when the PR closes or changes revision. To confirm
a retry reused the archive, look for `Private preview archive retained` and
`Private preview archive reused` for the same PR and head in the service journal.

The host checks the build workflow against the protected base at the dispatch
revision and rereads state after deploying the image. The container has no Docker networking,
published ports, or durable application data. The host reaches it through a
Unix socket in its own directory. The trusted host seals that directory before
the unprivileged loopback proxy can route to it. GitHub receives a deployment
link only after both language routes serve the expected revision. Closing the PR withdraws the route and stops the trial container.
The proxy expires manifests automatically when reconciliation stops.
Use `journalctl -u mstefan-private-preview-reconcile.service` to inspect failures.
Each failed PR logs its phase, exception type, code location and a known reason
when available. Provider responses and command arguments stay out of the log.

## Installation and acceptance

Use a reviewed, pinned copy of `scripts/pr-preview` under
`/opt/mstefan-private-previews`, owned by root and writable only by root. Create
a dedicated local preview group. Set the state directory
`/var/lib/mstefan_private_previews` to root, that group, and mode 0750. The
proxy runs as UID 65534 with that GID and receives no credentials or Docker
socket. Load a trusted Node image on the host and use its immutable image ID for
`TOOL_IMAGE`; never use a PR image for a control process.

Install the four units in this directory. The socket mount is capped at 16 MiB and
256 inodes. Start it before the proxy so the container sees that mount. The proxy uses the root-owned
`/etc/mstefan-private-previews/proxy.env` containing `PROXY_GID` and
`TOOL_IMAGE`. Store the dedicated, finite-lifetime repository-scoped GitHub credential in
1Password and set the protected root-only
`/etc/mstefan-private-previews/github-token` file through the credential handoff.
It is limited to this repository with Actions, Contents, and Pull requests read access
and Deployments write access. The app containers never receive it.

The root-owned `/etc/mstefan-private-previews/activation.json` has exact fields
`mode: "automatic"`, `tool_image` (the same image ID) and `proxy_gid`.
The host migrates the existing selection to `actives.json` and tracks each
PR until withdrawal completes. Verify two different revisions through their
respective private URLs, then close one PR and check the other still serves.

The Infra private HTTPS gateway supplies the private wildcard host route
and a DNS-only wildcard pointing to its Tailscale IP. Route numbered PR hosts
to `127.0.0.1:3150` and allow only the authorized review device at the gateway.
Existing exact DNS records retain precedence.
The proxy assumes that gateway enforces identity and never consumes credentials
from browser headers. Verify the hostname and private access outside the pilot
container before running reconciliation.

Start the proxy and run the reconcile service once by hand. Verify both
languages, the exact revision, the GitHub deployment URL, and a rejected
unapproved client. Replay it and check it reuses the deployment. Enable the 30-second timer, then close the acceptance PR and verify that both
the live link and its image and container disappear on a scheduled run. After
acceptance, enable `MSTEFAN_PRIVATE_PREVIEWS_ENABLED=true`, then unset the pilot
variable.
Failures are visible in the reconcile unit journal. Routes expire if reconciliation
stops, and the attended pilot activation itself has a hard expiry.

## Stop and rollback

Unset the build variable and stop the timer. To withdraw
all active private previews, set the ongoing activation's `mode` to `disabled`
and run the reconcile service once. An attended pilot uses a past `expires_at`
instead. Verify the owned deployment is inactive and the preview image and
container are gone before stopping the proxy. Remove the dedicated preview
gateway route and wildcard DNS record through the private HTTPS rollback.

## Optional registry publication

`publish-private-preview-image.yml` adds a trusted publisher after the existing
PR image build. Enable `MSTEFAN_PRIVATE_PREVIEW_GHCR_PUBLISH_ENABLED=true` only
after verifying the private `ghcr.io/mstefan-dev/mstefan-dev-preview` package,
publisher permissions and a real Docker 29 archive copy with identical root OCI
digest. While the source repository belongs to `Itakello`, configure
`GHCR_PUBLISH_TOKEN` and `GHCR_PUBLISH_USERNAME` as for production publication.
The publisher checks the current internal PR, exact build run, unchanged build
workflow, artifact checksum and bounded OCI metadata. It copies all manifests
with `skopeo --preserve-digests` and uses a separate immutable tag per PR, revision and build run.

Successful publication emits a seven-day `private-preview-registry-receipt-<run>`
artifact binding PR, head, build run, source artifact identity and registry root
digest. The source artifact checksum and OCI image digest are distinct values.
The host continues to deploy through the existing artifact path. Registry-based
host consumption requires a separately verified receipt and reader integration.

When installing the extracted validator, install `preview_image.py` beside
`private-host.py` before updating the host script. Update both from the same
reviewed revision. The publisher activation variable does not change host
routing, artifact expiry or preview access policy.

## Optional registry image consumption

Registry consumption remains disabled until a real successful phase-one receipt
and Docker 29 root-digest load proof exist. The existing reconcile unit runs as
root and already uses systemd `LoadCredential` for its GitHub reader. After
reviewing and installing the matching host scripts, use the optional
`mstefan-private-preview-registry.conf` as a drop-in for that unit. It adds a
separate `ghcr-reader` credential and reads the nonsecret
`MSTEFAN_GHCR_USERNAME` from `/etc/mstefan-private-previews/registry.env`.
Provision `/etc/mstefan-private-previews/ghcr-reader` from the 1Password-managed
read-only `read:packages` credential, root-owned mode 0600. The Docker credential
configuration stays opaque. No registry credential reaches the preview runtime
or the Node resolver container.

Install `registry_image.py`, `private-registry.mjs` and the matching existing
host/validator/resolver files together before adding the drop-in. The registry
path is restricted to persistent reconciliation. It selects the newest matching build with a unique
successful publisher receipt tied to the exact same-repository build run, PR,
head and unchanged trusted publisher definitions, and rechecks the current PR.
Receipt ambiguity or mismatched provenance blocks the operation.

Registry manifests and blobs are fetched by immutable root digest with bounded
metadata, individual lengths and a three-GiB total transfer/archive budget.
Blob storage redirects are restricted to `pkg-containers.githubusercontent.com`
and receive no registry Authorization header. The generated Docker/OCI archive
passes the shared configuration, checksum and expanded-allocation validator
before the existing image ownership proof, sixteen-GiB-plus-allocation check and
queue lease permit Docker load. The existing eight-GiB temporary reserve and
preview access/expiry rules continue to apply. Verify the resulting loaded root
ID against the receipt before activation. A verified same-head local cache can
serve the existing reconciliation flow after source artifact expiry.

Remove the drop-in to select the original artifact transport again. Preserve
verified local image proofs when reverting transport selection.

## Public data at startup

Install the reviewed `public_snapshot.py` and `public-activity.mjs` beside the
matching host and startup scripts, plus `lib/activityData.ts` as
`/opt/mstefan-private-previews/activityData.ts`. Keep this projection pinned to
the production schema. Restart the proxy with the matching `private-proxy.mjs`
for public file routes and screenshot redirects. The trusted host reads the production Payload volume
`openship-mstefan-payload-data` in a SQLite read transaction, selects published
fields and linked files, and projects Activity with the trusted Node image.
Only the resulting temporary directory is bound read-only into the offline
container. A failed export or import blocks startup. Each new container gets
a fresh snapshot. A healthy running revision keeps its data until restarted.

For extra examples in PR 123, add `scripts/pr-preview/scenarios/pr-123.mjs`
to that PR. The offline runner imports it after loading the public data and
before starting Next. It can use `node:sqlite` on `/data/.payload-local.db`.
Remove it before merging. Other PR numbers never run it.
