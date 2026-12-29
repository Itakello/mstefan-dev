# Website environments

| Environment | Entry point | Data and editing |
| --- | --- | --- |
| Sandbox | https://sandbox.mstefan.dev | Synthetic CMS content, uploads, Projects and Stack; freely editable. |
| Staging | https://staging.mstefan.dev | Production-derived CMS content/uploads and copied website Projects/Stack; freely editable until the next refresh. |
| Production | https://www.mstefan.dev | Published site and canonical data. |

Sandbox and Staging require tailnet access, including CMS access at `/admin`. Normal TLS, private CMS entry points, dedicated sign-in and upload cleanup were verified on 2026-10-11. Production's public endpoint does not expose the CMS. Private routing must remain bound to the tailnet address; a friendly DNS name alone does not establish isolation.

Each environment has separate Payload storage and signing credentials. Edit Projects and Stack in that environment's `/admin`. Sandbox and Staging use dedicated CMS accounts saved in 1Password as `mstefan.dev Sandbox CMS` and `mstefan.dev Staging CMS`.

OpenShip identifies Staging as project `mstefan-payload-preview`, with the existing `Review preview` label and `preview` scope. Sandbox is project `mstefan-payload-sandbox`, with `development` scope. Use these exact scopes when inspecting or changing environment variables; they are distinct from the human-facing environment names.

## Portfolio data boundary

Payload owns published Projects, Stack and their relationships alongside the existing localized pages, career, media and documents. Staging refresh copies the database and uploads, preserves dedicated Staging accounts and verifies nonempty published Projects and Stack before switching its data volume. Sandbox remains synthetic and is not a production refresh target.

Complete the initial portfolio import on an isolated copy and verify both languages before activating this revision. Preserve a matching database and uploads backup with the previous image for recovery. Existing unfinished Notion refresh journals require their retained operator version for rollback before this command can replace it.

## Attended Staging refresh

A refresh replaces Staging experiments with a fresh production snapshot. It is explicitly requested and attended; no scheduler keeps Staging synchronized. Keep Staging stopped until the copied database and uploads are verified.

### Supported command

Run on the verified Docker/OpenShip host as root, from a trusted checkout containing both `deploy/payload-production` and `deploy/event`. The command reuses the active Staging image; it does not pull source or rebuild. Keep other attended deployment/host writers and CMS editors out of the refresh window. It holds the production event controller's existing lock for the whole operation; that lock does not control arbitrary host processes or provider-console operators.

```sh
python3 deploy/payload-production/staging_refresh.py plan --credentials-file /run/mstefan-staging-refresh/credentials.json
python3 deploy/payload-production/staging_refresh.py apply --credentials-file /run/mstefan-staging-refresh/credentials.json
```

`plan` performs reads without signing in, stopping runtimes, creating a snapshot or checkpointing SQLite. `apply` generates a unique run ID, snapshots production during a brief stop, restarts and checks production, prepares a new isolated volume, cuts over Staging and verifies readiness. Its private journal and recovery archive remain under `/var/backups/mstefan-payload/staging-refresh/<run-id>`. A reported `ready` includes dedicated sign-in, both locales' globals/pages, Projects and Stack rendering, upload hashes, the retained image/commit and sole writer. It leaves recovery volumes intact.

Prepare the credential bundle through protected 1Password transport in a root-owned mode-0700 temporary directory; the JSON file must have mode 0600 and exactly these keys:

- `openship`: project/deployment reads for Production and Staging, plus only Staging mount update and native refresh where installed permission granularity permits. The installed native refresh also requires View access to GitHub repository `mstefan-dev/mstefan-dev` for its repository admission check; keep source-file access disabled.
- `staging_email` and `staging_password`: the dedicated Staging CMS login from 1Password.

Credentials are execution prerequisites, not supplied by the repository. Do not reuse the revoked setup token, place values in arguments/logs, or save a broad provider token as a workaround. Remove the exact temporary bundle after the attended command finishes. `plan` cannot prove write capability without a mutation; missing write access fails the apply and enters recovery.

Preflight compares migration/dependency/startup Git identities and WAL-aware SQLite schema/applied migration signatures. Migration, lockfile or startup changes refuse refresh until Staging is aligned and verified. Other protected configuration differences require an independent compatibility review in root-owned mode-0600 `/etc/mstefan-staging-refresh/compatibility.json`. The receipt contains exact `production` and `staging` objects with `commit` and `image`, the full sorted `reviewed_paths`, `standards: clean`, `spec: clean`, and Unix `expires_at` within seven days. A receipt only clears reviewed source differences; it never waives the SQLite or restore integrity checks. Labels/test-only changes can be reviewed without rebuilding Staging. Unfamiliar hooks, validation or schema-generating changes cannot be inferred safe from equal database schemas.

Failures attempt bounded recovery before returning nonzero. An interrupted or uncertain native submission is never blindly repeated; Staging can remain stopped with `recovery_required`. Once its exact provider outcome is terminal and identified, recover the retained run:

```sh
python3 deploy/payload-production/staging_refresh.py rollback --run-id <exact-reported-run-id> --credentials-file /run/mstefan-staging-refresh/credentials.json
```

A native submission with no returned ID requires operator reconciliation. Inspect the exact provider result and protected journal; do not erase the pending intent or repost to force progress. `rollback` recovers unfinished runs, not later experiments after a successful refresh. The following steps describe the underlying operation and attended recovery boundaries.

1. Verify the exact production and Staging deployment containers, their mounted volumes, all writers and current restart policies. Preserve Staging's current volume, dedicated accounts and deployment configuration for recovery. Refuse ambiguous identities, shared volumes or multiple writers.
2. Stop every production writer, temporarily disable automatic restarts and verify they remain stopped. Run [the backup command](BACKUP.md#manual-backup) with a **new run ID** and a private output directory. Verify success, then restore the recorded production restart policies and restart production. Confirm the public site works before continuing. An existing run ID returns its old archive rather than taking a fresh snapshot.
3. Stop every Staging writer and disable automatic restarts. Checkpoint its SQLite WAL with `PRAGMA wal_checkpoint(TRUNCATE)` while stopped; verify completion and no nonempty WAL/SHM/journal sidecars. Create a fresh empty target volume, separate from production, existing Staging and the archive. Prepare it using the supported command below; the paths and run ID must refer to the verified snapshot and account donor.

   ```sh
   python3 deploy/payload-production/staging_restore.py \
     --archive /absolute/private-backups/payload-20261012-staging-refresh.tar \
     --run-id 20261012-staging-refresh \
     --production-data-dir /absolute/production-data \
     --staging-db /absolute/stopped-staging-data/.payload-local.db \
     --target-dir /absolute/new-staging-volume \
     --staging-stopped
   ```

   Substitute actual paths and a run ID before executing. Follow [the restore prerequisites](BACKUP.md#prepare-an-on-demand-staging-refresh), including caller ownership and path permissions. The production path identifies the archive's source; restoration does not write production. The helper retains dedicated Staging identities/password credentials, removes production authentication and transient state, and verifies database/upload integrity. Set prepared files' ownership to the verified runtime UID/GID before mounting them.
4. Compare the prepared database's published Projects and Stack against the fresh production inventory. Stop if either is empty or differs.

5. Switch only the Staging project's `/data` mount to the newly prepared volume. Use OpenShip's native deployment refresh to reuse that project's active application image, then verify the resulting commit, mount and sole writer. A data refresh does not require rebuilding or pulling a different code version. Keep the old runtime stopped so it cannot reclaim the port or write its retained volume.
6. Verify Staging's dedicated sign-in, published Home/About/Career in both locales, copied uploads and rendered Projects/Stack. Exercise a reversible edit and a uniquely identified test upload; remove only that exact verified test artifact. Inspect the masked deployment environment, separate volumes/credentials, private HTTPS access, and continued public production health/CMS denial. Restore the intended restart policy for the new active runtime only after the mount and identity checks pass.

If preparation fails before cutover, preserve its failure evidence, restore the recorded Staging configuration/restart policy and resume the old runtime. After cutover, stop the new sole writer before switching back to the retained old volume/image. Verify sign-in, data and production health again. Do not delete recovery volumes or snapshots during a failed refresh.

Backups contain production account records and remain private even though the prepared Staging database removes those credentials. Off-host backup transfer, encryption, retention and a full disaster-recovery drill are separate operations; this procedure establishes an attended environment refresh.
