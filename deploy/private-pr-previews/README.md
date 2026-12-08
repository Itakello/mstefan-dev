# Opt-in private PR previews

A PR targeting master in this repository opts in with the `preview` label. The
ordinary PR workflow builds that head and keeps one digest-bound artifact for a
day. It receives read-only contents access and no production credentials.
`MSTEFAN_PRIVATE_PREVIEW_PILOT_PR` enables one PR during acceptance.
`MSTEFAN_PRIVATE_PREVIEWS_ENABLED` enables the build for other opt-ins only after
host capacity and multiple-PR reconciliation are proven.

The host pilot reconciles one numbered PR every 90 seconds. It accepts only
matching build workflow blobs at the current head and protected base, and it
rereads state after deploying the image. The container has no Docker networking,
published ports, or durable application data. The host reaches it through a
Unix socket in its own directory. The trusted host seals that directory before
the unprivileged loopback proxy can route to it. GitHub receives a deployment
link only after both language routes serve the expected revision. Removing the
label or closing the PR withdraws the route and stops the trial container.
The proxy expires manifests automatically when reconciliation stops.

## Pilot installation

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
`TOOL_IMAGE`. Store the dedicated seven-day GitHub pilot credential in
1Password and set the protected root-only
`/etc/mstefan-private-previews/github-token` file through the credential handoff.
It is limited to this repository with Actions, Contents, and Pull requests read access
and Deployments write access. The app containers never receive it.

The pilot authorizes only the PR numbered in root-owned
`/etc/mstefan-private-previews/activation.json`. Its exact fields are `pr`,
`expires_at` (Unix seconds, at most seven days ahead), `tool_image` (the same
image ID), and `proxy_gid`. Keep the workflow pilot variable on the same PR.
Use a PR whose build workflow is already on the protected base.

Add the approved PR hostname to the tailnet-bound private HTTPS gateway, with
DNS-only resolution to its Tailscale IP. Route the exact hostname to
`127.0.0.1:3150` and allow only the authorized review devices at the gateway.
The proxy assumes that gateway enforces identity and never consumes credentials
from browser headers. Verify the hostname and private access outside the pilot
container before running reconciliation.

Start the proxy and run the reconcile service once by hand. Verify both
languages, the exact revision, the GitHub deployment URL, and a rejected
unapproved client. Replay it and check it reuses the deployment. Remove the
label or close the PR and verify both the live link and the container disappear.
Restore the label with a fresh exact build before enabling the 90-second timer
for the bounded pilot. Failures are visible in the reconcile unit journal.
The activation expires and the routes fail closed even if reconciliation stops.

## Stop and rollback

Stop the timer and proxy to withdraw access immediately. Set `expires_at` in
the existing activation file to a past time and run the reconcile service once
to remove its verified containers and mark its deployment inactive. Remove the
one pilot DNS record and gateway entry through the existing private HTTPS
rollback. Unset the repository’s pilot PR variable.
