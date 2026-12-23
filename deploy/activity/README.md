# Daily activity archive

`refresh.py` collects completed UTC days from GitHub, OpenShip and Prometheus.
The worker publishes only the aggregate fields accepted by the Activity page.
It requires Python 3 and uses no model. The expected cadence is one run daily
at 02:15 UTC with up to five minutes of jitter and a 45-minute run deadline.

The immutable, externally prepared `seed.json` contains the validated historical
snapshot and `historicalThrough`. Store it in `/var/lib/mstefan-activity` with
mode 0640 and keep the directory owned by the dedicated worker. Daily records
under `days/` preserve observations beyond provider retention. Archive that
directory with the existing host backup system. The application reads only the
materialized `activity.json`; its database backups do not cover the archive.
No seed, tokens or actual private account statistics belong in this repository.

Prepare a protected `/etc/mstefan-activity/refresh.env` with dedicated read-only
`ACTIVITY_GITHUB_TOKEN` and `ACTIVITY_OPENSHIP_TOKEN`, plus `ACTIVITY_OUTPUT`
pointing at the verified application's activity snapshot path. Optional
`ACTIVITY_OPENSHIP_URL` and `ACTIVITY_PROMETHEUS_URL` override the established
host-local OpenShip and private monitoring endpoints. Scope OpenShip reads to
the two configured production projects. Its responses contain environment
variables, so the worker projects rows directly to counts without persisting
responses. Tokens, request exceptions and response bodies never enter logs.

Before enabling the timer, run the refresh manually against a recovery copy,
replay it to prove idempotency, force a source failure, and verify the consumer.
The service bind-mounts the verified production volume's `activity` subdirectory
into its private state directory so the worker can write the snapshot without
access through the Docker storage parent directories. Prepare the source with
the worker as owner, the application runtime GID as group and mode 2750. Set
`ACTIVITY_OUTPUT=/var/lib/mstefan-activity/published/activity.json` and confirm
the application's runtime can read the group-owned mode-0640 snapshot. The
archive stays independent of the Payload database. Check the first scheduled run and its journal output
before calling daily updates active. Production activation follows preview
approval. This repository does not enable the timer.

```sh
python3 deploy/activity/refresh.py materialize --directory /path/to/archive
python3 deploy/activity/refresh.py refresh --directory /path/to/archive --output /path/to/activity.json
python3 -m unittest discover -s deploy/activity -p 'test_*.py'
```

Each refresh rereads the latest three completed UTC days after the seed cutoff
to reconcile late GitHub indexing and telemetry. Identical observations leave
journal files unchanged. An absent agent sample preserves a previously
recorded value. Delivery points are replaced as whole observations; an entirely
missing scrape preserves the previous point. All reconciliation reads complete before corrections
replace their dated records atomically. Earlier days remain preserved.
Each complete new day is atomically saved
before materialization. A retry resumes after the last saved day, including
when a previous run saved some days and failed later. A source error preserves
the previously published snapshot, exits unsuccessfully and is visible in
`systemctl status mstefan-activity` and `journalctl -u mstefan-activity`.
The UI uses snapshot dates to show overdue data. No external recipient is added.
The timer catches up at most 31 days per invocation; larger gaps require
attended bounded windows via `--through YYYY-MM-DD`, before telemetry retention
expires. Disable with `systemctl disable --now mstefan-activity.timer`.
Recovery uses the retained seed and daily journal to materialize again.

Missing telemetry yields unknown daily values. Monthly totals sum available
recorded observations and preserve known historical values, so incomplete
coverage produces a partial recorded total. The recent counter stays unknown
when its latest UTC day has no observation and retains seven dated daily slots. Agent usage after the seed cutoff comes
from delta telemetry. Thread starts count recorded start events, while the
historical seed counts deduplicated local threads. Cached input is included in
Codex total tokens. Guardian and internal memory activity are excluded. The
seed's model label stays fixed for its cutoff month; subsequent labels use
the latest observed dominant daily main-thread model.

Delivery observations preserve rolling 30-day and 90-day snapshots. A metric
without its availability flag stays unknown. Provider attempt failure rates
use failed and partial-failure outcomes, with canceled attempts excluded.
Incident rates use verified or operator-classified confirmed releases. The
classified-only rate is shown with its coverage when outcomes are incomplete.
Recovery observations count verified or operator-recorded recovery timestamps.
Older archive points without these fields retain their original observations.
The collector grants no authority to classify incidents or alter deployments.
