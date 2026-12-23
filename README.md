# orca-metrics

orca-metrics is an [Orca](https://github.com/stablyai/orca) plugin and a small collector that export workspace and agent activity as Prometheus metrics.

![Grafana dashboard with agents, workspaces, disk use and collector health](dashboards/dashboard.png)

## How it fits together

The Orca plugin sends workspace and agent events to the collector, and the collector polls the Orca CLI (`project list`, `worktree ps`) in the background. The collector serves the current state for Prometheus to scrape, and Grafana reads from Prometheus.

```text
Orca plugin (events) --+
                       +--> collector on 127.0.0.1:9464 --> Prometheus --> Grafana
Orca CLI (polled)  ----+
```

The collector keeps no history; your metrics backend stores what it scrapes.

## Requirements

- Orca 1.4.246 or newer with plugins turned on (Settings > Plugins)
- Orca 1.4.252 or newer for the terminal install in the quick start, since 1.4.246 has no `orca plugin install`
- Orca running on the collector's machine, with its CLI (`orca-ide` or `orca`) on `PATH`
- Node.js 22.18 or newer
- A Prometheus-compatible backend

The plugin was verified on Orca 1.4.302.

Linux is tested. macOS should work but is untested. Windows is not supported.

## Quick start

1. Run the collector with `npx orca-metrics serve`, or install it as a service (see [Running the collector as a service](#running-the-collector-as-a-service)).
2. Install the plugin, one of two ways:
   - From a terminal (Orca 1.4.252 or newer), run `orca plugin install harrisiirak/orca-metrics-plugin`. On Debian the command is `orca-ide`. The install command stops with `approval_required`, lists what the plugin asks for and prints the command to run again with `--approve`.
   - In Orca, open Settings > Plugins, find the plugin, review it and enable it.

   Either way the plugin asks for its own storage, to read your projects and workspaces (names, branches, paths and agent status) and the terminals in them, to be notified when those projects and workspaces change, to be notified when agent status changes, and to read and change its own settings. The plugin does not use terminal contents.
3. Scrape `127.0.0.1:9464/metrics` (see [Scraping](#scraping)).
4. Import the dashboard, [`dashboards/orca-metrics.json`](https://github.com/harrisiirak/orca-metrics-plugin/blob/master/dashboards/orca-metrics.json), in Grafana. Download it with:

   ```bash
   curl -fsSLO https://raw.githubusercontent.com/harrisiirak/orca-metrics-plugin/master/dashboards/orca-metrics.json
   ```

   Then go to Dashboards > New > Import and upload the file. The import does not ask for a datasource, so after importing, pick the Prometheus datasource in the **Datasource** dropdown at the top of the dashboard.

## What leaves Orca

- **Plugin to collector:** The plugin posts batches of events to the Collector URL setting, by default `http://127.0.0.1:9464/ingest` on the same machine. Each event has its name, the time the plugin received it, and a payload with only the fields the collector reads: workspace ids, workspace paths, branch names, pane keys, agent states and, on agent status events, Orca's own `receivedAt` time. Every other payload field is dropped, so prompts, task titles, agent messages, terminal ids and session ids are not forwarded.
- **Collector to the metrics backend:** `/metrics` exposes project names, project ids (a Git project's id names its repository, such as `github:<owner>/<repo>` or `git:<host>/<owner>/<repo>`; other projects use `repo:<id>`), workspace ids (the `worktree` label; for a Git worktree the id contains the workspace's full path), branch names, agent types and states, the paths of leftover directories, and the statuses, timestamps, counts and disk sizes listed under [Metrics](#metrics). Whoever scrapes it, and wherever that scraper writes, receives those. `/api/summary` on the same port also returns project names, branches, workspace statuses and the error text of any source that is down.

Neither the plugin nor the collector sends anything to its author or to any service of its own. There is no telemetry.

## Running the collector as a service

The install script installs the collector from npm into its own folder and runs it as the systemd user service `orca-metrics.service`. Download the script from the repository and run it with `bash`:

```bash
curl -fsSLO https://raw.githubusercontent.com/harrisiirak/orca-metrics-plugin/master/scripts/install-service.sh
bash install-service.sh
```

Running it again updates the collector, rewrites the unit and restarts the service. The script reads these variables, and each one has a default:

- `NODE_BIN`: the Node.js binary; default is `node` found on `PATH`.
- `ORCA_BIN`: the Orca CLI; default is `orca-ide` found on `PATH`, else `orca`.
- `PREFIX`: the folder the npm package goes into; default `~/.local/share/orca-metrics`, or under `$XDG_DATA_HOME` when that is set.
- `PACKAGE`: the npm package to install; default `orca-metrics@latest`. It may also be a tarball path.

The unit runs as the current user, because the Orca CLI talks to that user's Orca runtime; it starts at boot only when lingering is on (`loginctl enable-linger`).

With nvm, `NODE_BIN=~/.nvm/current/bin/node` keeps the unit working across Node upgrades. That path needs `NVM_SYMLINK_CURRENT=true` in the environment and a later `nvm use`, because a default nvm install creates no `~/.nvm/current` link.

Logs: `journalctl --user -u orca-metrics`.

On macOS, run `npx orca-metrics serve` under a process manager of choice.

## Configuration

The collector reads `~/.config/orca-metrics/config.yaml` (or `$XDG_CONFIG_HOME/orca-metrics/config.yaml`). The file is optional, and each key has a default:

```yaml
host: 127.0.0.1
port: 9464
pollIntervalSec: 30
# orcaBin: orca-ide
workspacesDir: ~/orca/workspaces
diskIntervalSec: 900
```

Without `orcaBin` the collector uses the environment variable `ORCA_METRICS_ORCA_BIN` (the service script sets it from `ORCA_BIN`), else `orca-ide` when it is on `PATH`, else `orca`. On a Linux desktop without `orca-ide`, a bare `orca` may be the GNOME screen reader; set `orcaBin` to the Orca CLI's full path then.

## Metrics

### Workspaces and projects

A *workspace* is any Orca worktree, the project's main checkout included; `main="true"` marks the checkout.

| Metric | Labels |
|---|---|
| `orca_workspace_info` (=1) | runtime, project, worktree, branch, status, archived, main |
| `orca_workspace_created_timestamp_seconds` | runtime, project, worktree |
| `orca_workspace_last_activity_timestamp_seconds` | runtime, project, worktree |
| `orca_workspace_pr_linked` (0/1) | runtime, project, worktree |
| `orca_workspaces` (count) | runtime, project, archived, main |
| `orca_project_info` (=1), `orca_project_created_timestamp_seconds` | runtime, project, project_id |
| `orca_collector_source_up`, `orca_collector_poll_errors_total`, `orca_collector_last_success_timestamp_seconds`, `orca_collector_poll_duration_seconds` | runtime, source |
| `orca_collector_snapshot_truncated` (0/1) | runtime |

If a poll fails, the last good snapshot is still served. Alert on `orca_collector_source_up == 0` or on a stale `orca_collector_last_success_timestamp_seconds`.

### Agent activity and the plugin

The collector tracks how long each agent pane spends in each state (`working`, `blocked`, `waiting`, `done`).

The poll of `orca worktree ps` alone gives poll-interval precision; the Orca plugin at the root of this repository forwards `agent.status.changed`, `workspace.created` and `workspace.removed` events to `POST /ingest`, so state changes between polls are timed exactly.

Prompts, task titles and agent messages are never kept or exported: the Orca CLI's output contains them, and the collector drops them when it reads it. The plugin forwards only workspace ids, paths, branches, pane keys, agent states and event times.

| Metric | Type | Labels |
|---|---|---|
| `orca_agent_panes` | gauge | runtime, project, agent_type, state, subagent |
| `orca_agent_state_seconds_total` | counter | runtime, project, worktree, agent_type, state |
| `orca_agent_state_transitions_total` | counter | runtime, agent_type, from, to |
| `orca_workspace_live_terminals` | gauge | runtime, project, worktree |
| `orca_workspace_last_output_timestamp_seconds` | gauge | runtime, project, worktree |
| `orca_plugin_events_total` | counter | event |
| `orca_plugin_events_rejected_total` | counter | - |
| `orca_plugin_requests_rejected_total` | counter | reason (`origin`, `content_type`, `too_large`, `malformed`, `too_many_events`) |
| `orca_plugin_last_event_timestamp_seconds` | gauge | - |

`agent_type` is `unknown` until a poll supplies it, and `subagent` is `true` for panes with a parent pane.

Counters live in memory and reset when the collector restarts; `rate()` and `increase()` handle the reset.

`orca_plugin_last_event_timestamp_seconds` is absent until the first event arrives.

### Leftover worktrees and disk use

Every `diskIntervalSec` the collector scans the workspace root, compares it with Orca's workspace list and measures disk use; this runs only for the local runtime.

Only workspaces on the local host (`hostId` `local`) are compared and measured; workspaces on remote hosts are ignored.

Main checkouts are measured but never reported as leftovers, even when their directory is missing.

The first sample runs after the first successful CLI poll, so a collector whose CLI poll keeps failing never samples.

A missing workspace root is treated as "no workspaces yet" (the source stays up and no leftovers are reported); only an unreadable root marks the `filesystem` source down.

| Metric | Labels | Meaning |
|---|---|---|
| `orca_workspace_disk_bytes` | runtime, project, worktree | Allocated disk bytes of the workspace directory |
| `orca_orphaned_worktree_info` | runtime, kind, project, path | Leftover worktree; the value is always 1 |
| `orca_orphaned_worktree_disk_bytes` | runtime, project, path | Allocated disk bytes of a leftover directory; absent for `missing_dir` and for a leftover that cannot be read |
| `orca_orphaned_worktree_last_check_timestamp_seconds` | runtime | Unix time of the last comparison of the workspace root with Orca's workspace list |

Scanner health is exposed through the existing `orca_collector_source_up`, `orca_collector_poll_errors_total`, `orca_collector_last_success_timestamp_seconds` and `orca_collector_poll_duration_seconds` with `source="filesystem"`.

#### Leftover kinds

`untracked_dir` is a directory under the workspace root that Orca does not list; remove it with `git worktree remove` from its repo, or delete the directory.

For `untracked_dir`, `project` is the directory name under the root, which may not be a registered project.

`missing_dir` is an Orca workspace whose directory is gone; remove the workspace in Orca.

While Orca's CLI snapshot is missing, older than two poll intervals, or truncated, leftover detection is skipped and the previous leftover list is kept; the last comparison time is exported so a stale list can be alerted on.

A leftover directory that cannot be read stays in the list without a size, and a workspace that cannot be read has no size series.

A known leftover beneath a project directory that becomes unreadable stays in the list without a size.

A workspace removed in Orca after the collector's last poll can appear as `missing_dir` until the next sample.

Sizes are allocated bytes, and pnpm hard links count in full for each workspace, so the sum over workspaces can exceed real disk use.

## Queries

### Lifecycle queries (PromQL)

| Question | PromQL |
|---|---|
| Active workspaces per project | `sum by (project) (orca_workspaces{archived="false"})` |
| Workspace age | `time() - orca_workspace_created_timestamp_seconds` |
| Idle time | `time() - orca_workspace_last_activity_timestamp_seconds` |
| Stale (idle > 7 days) | `count((time() - orca_workspace_last_activity_timestamp_seconds) > 7 * 86400)` |
| Created in the last 24h (still present) | `count(orca_workspace_created_timestamp_seconds > time() - 86400)` |
| Removed in the last 24h | `count(count by (runtime, worktree) (last_over_time(orca_workspace_info[1d])) unless on (runtime, worktree) orca_workspace_info)` |
| Lifetime of workspaces removed in the last 24h | `(last_over_time(timestamp(orca_workspace_created_timestamp_seconds)[1d:1m]) - last_over_time(orca_workspace_created_timestamp_seconds[1d])) unless on (runtime, worktree) orca_workspace_created_timestamp_seconds` |
| Time to first PR | `min_over_time(timestamp(orca_workspace_pr_linked == 1)[30d:5m]) - on (runtime, worktree) orca_workspace_created_timestamp_seconds` |

The subquery resolutions (`1m`, `5m`) bound the precision of the removal and PR times.

Gaps in scraping (the collector or Prometheus down longer than the 5-minute staleness window) make every workspace look removed in the "removed"/"lifetime" queries for that window; this is the accepted cost of the stateless design.

### Agent queries (PromQL)

| Question | PromQL |
|---|---|
| Agent busy time per day, by agent type | `sum by (agent_type) (increase(orca_agent_state_seconds_total{state="working"}[1d]))` |
| Time agents waited on you, per day | `sum(increase(orca_agent_state_seconds_total{state=~"blocked\|waiting"}[1d]))` |
| Agents working right now | `sum by (agent_type) (orca_agent_panes{state="working"})` |
| Plugin delivering (while agents are active) | `time() - orca_plugin_last_event_timestamp_seconds < 3600` |
| Refused plugin requests | `sum by (reason) (increase(orca_plugin_requests_rejected_total[1h]))` |

`/ingest` is unauthenticated and bound to localhost; any local process can post to it.

### Disk queries (PromQL)

| Question | PromQL |
|---|---|
| Leftover worktrees | `orca_orphaned_worktree_info` |
| Disk used by leftovers | `sum(orca_orphaned_worktree_disk_bytes)` |
| Largest workspaces | `topk(5, orca_workspace_disk_bytes)` |
| Leftover list out of date | `time() - orca_orphaned_worktree_last_check_timestamp_seconds > 3600` |
| Scanner failing | `orca_collector_source_up{source="filesystem"} == 0` |

The "Leftover list out of date" threshold of 3600 seconds assumes the default `diskIntervalSec` of 900; otherwise use about 2 x `diskIntervalSec`.

## Scraping

The collector keeps no history; a Prometheus-compatible backend scrapes `/metrics` and stores it.

Endpoints: `/metrics` (Prometheus), `/api/summary` (JSON), `/healthz`.

`/metrics` and `/ingest` share one listen address, and `/ingest` accepts writes without authentication, so exposing the collector beyond localhost also exposes `/ingest`.

### Alloy on the collector host (recommended)

The collector stays on `127.0.0.1`; Alloy scrapes it locally and remote-writes the samples. The Prometheus server must run with `--web.enable-remote-write-receiver`.

```alloy
prometheus.scrape "orca_metrics" {
  targets         = [{ __address__ = "127.0.0.1:9464", instance = "<host name>" }]
  job_name        = "orca_metrics"
  scrape_interval = "30s"
  forward_to      = [prometheus.remote_write.orca_metrics.receiver]
}

prometheus.remote_write "orca_metrics" {
  endpoint {
    url = "https://<prometheus host>/api/v1/write"
  }
}
```

If the Alloy config already has a `prometheus.remote_write` component, forward to its receiver instead of adding a second one.

### Prometheus scraping the collector directly

Set `host` in the collector config to an address Prometheus can reach, and restrict port 9464 to the Prometheus host with a firewall rule, since `/ingest` becomes reachable too.

```yaml
# ~/.config/orca-metrics/config.yaml
host: 0.0.0.0
```

```yaml
# prometheus.yml
scrape_configs:
  - job_name: orca_metrics
    scrape_interval: 30s
    static_configs:
      - targets: ['<collector host>:9464']
```

A 30 s scrape interval matches the default `pollIntervalSec`; scraping faster returns the same snapshot more often.

## Plugin behaviour

Orca's review prompt includes a trusted-worker notice: the plugin runs its own code in a separate Node.js process with your user account's access to the Orca host.

The plugin sends events to `http://127.0.0.1:9464/ingest`; the plugin's **Collector URL** setting in Settings > Plugins overrides it.

While the collector is down, the plugin buffers up to 500 events in its storage. There is no retry timer, so buffered events are delivered with the next forwarded event after the collector is back, and the plugin also tries to send them when it is deactivated.

A change to what the plugin asks for stops it until **Review & enable** is clicked again; update the collector first, since it must accept what the new plugin sends.

On a headless `orca serve` host, plugin events need the Electron runtime: set `ORCA_SERVE_RUNTIME=electron` for the server, because the default orcad runtime has no plugin service and then only the CLI-polled metrics arrive. Register the plugin in that server's profile, since the desktop client paired to that server edits the server's settings.

## Development

From the repository root:

```bash
pnpm install
pnpm test
pnpm lint
```

Load the repository root as a development plugin with `orca plugin dev load .`, or in Orca add the repository root under Settings > Plugins > Development folders. Adding the folder opens no dialog; the plugin row shows that it needs review. Click **Review & enable** on the Workspace Metrics for Prometheus row. The prompt lists the same grants that `orca plugin validate .` prints, including reading your projects, workspaces and their terminals. Then click **Enable plugin**.

`orca plugin validate .` checks the folder the way Orca loads it.

Orca restarts the plugin when a file in its folder changes, but only when it can hash the folder, and it skips `.git`, `.orca` and `node_modules` when hashing. A folder with a symlink cannot be hashed, so an Orca worktree, whose shared folders are symlinks, can keep running the old code after a source edit; run `orca plugin restart local.workspace-metrics` after each change there, or use a plain checkout for automatic reload.

### Releases

Run `pnpm run release 0.5.0` on `master`, or pass `patch`, `minor` or `major` instead of a version; the version must be higher than the latest release. The command sets the version in the three files (`package.json`, `packages/collector/package.json` and `orca-plugin.json`), rebuilds `CHANGELOG.md` from the commit messages, then commits and tags the release.

If the command refuses after it has edited the files, or a commit hook rejects the release commit, the edits stay behind and the next run fails on the dirty tree. For an abandoned attempt with no release commit, `git restore --source=HEAD --staged --worktree package.json packages/collector/package.json orca-plugin.json CHANGELOG.md` undoes them.

Push the commit and the tag with `git push --atomic origin master v0.5.0`. The tag publishes `orca-metrics` to npm and creates the release with that changelog section.

`CHANGELOG.md` is generated and not edited by hand.

## License

MIT, see [LICENSE](LICENSE).
