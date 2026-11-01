#!/usr/bin/env bash
# Builds the collector and installs it as a systemd user service (orca-metrics.service).
# Re-running it rebuilds, rewrites the unit and restarts the service.
# NODE_BIN and ORCA_BIN override the node and orca-ide found on PATH.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="orca-metrics.service"

NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
ORCA_BIN="${ORCA_BIN:-$(command -v orca-ide || true)}"
[ -x "$NODE_BIN" ] || { echo "node not found; set NODE_BIN" >&2; exit 1; }
[ -x "$ORCA_BIN" ] || { echo "orca-ide not found; set ORCA_BIN" >&2; exit 1; }

if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != "yes" ]; then
  echo "warning: lingering is off; the service stops at logout (enable: loginctl enable-linger $USER)" >&2
fi

(cd "$REPO_DIR" && pnpm install --frozen-lockfile && pnpm --filter @orca-metrics/collector build)

mkdir -p "$UNIT_DIR"
cat > "$UNIT_DIR/$UNIT" <<EOF
[Unit]
Description=orca-metrics collector (Prometheus exporter for Orca)
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Type=simple
WorkingDirectory=$REPO_DIR
Environment=PATH=$(dirname "$ORCA_BIN"):$(dirname "$NODE_BIN"):/usr/local/bin:/usr/bin:/bin
ExecStart=$NODE_BIN packages/collector/dist/cli.js serve
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable "$UNIT"
systemctl --user restart "$UNIT"
echo "installed $UNIT_DIR/$UNIT; logs: journalctl --user -u ${UNIT%.service}"
