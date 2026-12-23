# Opt-in private PR previews

A PR targeting master in this repository opts in with the `preview` label. The
ordinary PR workflow builds that head and keeps one digest-bound artifact for a
day. It receives read-only contents access and no production credentials.
`MSTEFAN_PRIVATE_PREVIEW_PILOT_PR` enables one PR during acceptance.
`MSTEFAN_PRIVATE_PREVIEWS_ENABLED` enables the build for other opt-ins after
the host runner and gateway have passed acceptance.

The host reconciles opted-in PRs every 90 seconds with one active preview slot.
It retains a still-eligible PR and withdraws it before selecting the oldest
eligible PR. Further labeled PRs wait for the slot. A waiting PR whose one-day
image artifact expires needs a fresh build via a head update or label reapply.
A new image load requires free space on the mounted containerd volume for its
verified OCI content and estimated snapshot allocation, up to 4 GiB, plus the
15 GiB deployment reserve and 1 GiB margin. The unpacked archive is separately
bounded to 3 GiB. Loads recheck actual capacity under the existing deployment
lock and Docker build queue lease. It accepts only
matching build workflow blobs at the current head and protected base, and it
rereads state after deploying the image. The container has no Docker networking,
published ports, or durable application data. The host reaches it through a
Unix socket in its own directory. The trusted host seals that directory before
the unprivileged loopback proxy can route to it. GitHub receives a deployment
link only after both language routes serve the expected revision. Removing the
label or closing the PR withdraws the route and stops the trial container.
The proxy expires manifests automatically when reconciliation stops.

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
`mode: "opt-in"`, `tool_image` (the same image ID) and `proxy_gid`. The
host persists its selected PR before creating runtime resources and clears the
selection only after withdrawal. For acceptance set the workflow pilot variable
to the disposable PR, verify it is the only labeled eligible PR, and use a head
whose build workflow is already on protected master. The original attended
pilot configuration with `pr`, `expires_at`, `tool_image` and `proxy_gid`
remains available for a manual, at most seven-day trial.

The Infra private HTTPS gateway supplies the private wildcard host route
and a DNS-only wildcard pointing to its Tailscale IP. Route numbered PR hosts
to `127.0.0.1:3150` and allow only the authorized review device at the gateway.
Existing exact DNS records retain precedence.
The proxy assumes that gateway enforces identity and never consumes credentials
from browser headers. Verify the hostname and private access outside the pilot
container before running reconciliation.

Start the proxy and run the reconcile service once by hand. Verify both
languages, the exact revision, the GitHub deployment URL, and a rejected
unapproved client. Replay it and check it reuses the deployment. Enable the 90-second timer, then close the acceptance PR and verify that both
the live link and its image and container disappear on a scheduled run. After
acceptance, enable `MSTEFAN_PRIVATE_PREVIEWS_ENABLED=true`, then unset the pilot
variable.
Failures are visible in the reconcile unit journal. Routes expire if reconciliation
stops, and the attended pilot activation itself has a hard expiry.

## Stop and rollback

Unset the ongoing build and pilot variables and stop the timer. To withdraw
the active private preview, set the ongoing activation's `mode` to `disabled`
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
The publisher checks the current labeled PR, exact build run, unchanged build
workflow, artifact checksum and bounded OCI metadata. It copies all manifests
with `skopeo --preserve-digests` and refuses a conflicting existing tag.

Successful publication emits a seven-day `private-preview-registry-receipt-<run>`
artifact binding PR, head, build run, source artifact identity and registry root
digest. The source artifact checksum and OCI image digest are distinct values.
The host continues to deploy through the existing artifact path. Registry-based
host consumption requires a separately verified receipt and reader integration.

When installing the extracted validator, install `preview_image.py` beside
`private-host.py` before updating the host script. Update both from the same
reviewed revision. The publisher activation variable does not change host
routing, artifact expiry or preview access policy.
