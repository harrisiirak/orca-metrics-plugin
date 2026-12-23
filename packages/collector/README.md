# orca-metrics

Prometheus exporter for [Orca](https://github.com/stablyai/orca) workspaces and agent activity.

The collector polls the Orca CLI and receives events from the Workspace Metrics for Prometheus plugin, and serves the result on `http://127.0.0.1:9464/metrics`. It keeps no history; a Prometheus-compatible backend scrapes and stores it.

    npx orca-metrics serve
    npx orca-metrics summary

It needs Node 22.18 or newer and Orca running on the same machine.

Setup, configuration, the metric list, the plugin and a Grafana dashboard are in the [repository README](https://github.com/harrisiirak/orca-metrics-plugin#readme).
