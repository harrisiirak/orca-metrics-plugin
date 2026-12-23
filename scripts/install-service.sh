#!/usr/bin/env bash
# Installs the orca-metrics collector from npm into its own folder and runs it as a systemd user service.
# Run it with `bash install-service.sh`. Re-running it updates the collector and restarts the service.
# NODE_BIN, ORCA_BIN, PREFIX and PACKAGE override the defaults. PACKAGE may be a tarball path.
set -euo pipefail

if ! command -v systemctl >/dev/null 2>&1; then
  echo "systemd not found; run the collector with: orca-metrics serve" >&2
  exit 1
fi

# Escapes a path for a double-quoted value in the unit file: % is doubled, and a backslash
# or a double quote gets a backslash in front of it.
unit_escape() {
  printf '%s' "$1" | sed -e 's/%/%%/g' -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

# ExecStart arguments also expand $NAME, so a literal dollar sign is written as $$.
unit_arg() {
  unit_escape "$1" | sed -e 's/\$/$$/g'
}

# The service starts in another directory, so a relative path gets the current folder in front.
# Absolute paths and empty values are returned unchanged, so symlinks and ".." keep their meaning.
absolute_path() {
  case "$1" in
    '' | /*) printf '%s' "$1" ;;
    *) printf '%s/%s' "${PWD%/}" "$1" ;;
  esac
}

# True when a path has a ".." part.
has_dotdot_part() {
  case "/$1/" in
    */../*) return 0 ;;
  esac
  return 1
}

is_executable_file() {
  [ -f "$1" ] && [ -x "$1" ]
}

NODE_BIN="$(absolute_path "${NODE_BIN:-$(command -v node || true)}")"
ORCA_BIN="$(absolute_path "${ORCA_BIN:-$(command -v orca-ide || command -v orca || true)}")"
is_executable_file "$NODE_BIN" || { echo "node not found; set NODE_BIN" >&2; exit 1; }
is_executable_file "$ORCA_BIN" || { echo "orca-ide or orca not found; set ORCA_BIN" >&2; exit 1; }
# systemd refuses these characters in the program path, and escaping does not help there.
case "$NODE_BIN" in
  *\"* | *\\* | *\'*) echo "node path has a quote, apostrophe or backslash, which systemd refuses as ExecStart; set NODE_BIN" >&2; exit 1 ;;
esac

UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT="orca-metrics.service"
PREFIX="$(absolute_path "${PREFIX:-${XDG_DATA_HOME:-$HOME/.local/share}/orca-metrics}")"
# npm collapses ".." by its own text rule, which can name another folder than the disk does.
# A PREFIX with ".." is resolved on disk first, so npm and the service use the same folder.
if has_dotdot_part "$PREFIX"; then PREFIX="$(realpath -m -- "$PREFIX")"; fi
PACKAGE="${PACKAGE:-orca-metrics@latest}"

if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != "yes" ]; then
  echo "warning: lingering is off; the service stops at logout (enable: loginctl enable-linger $USER)" >&2
fi

NODE_DIR="$(dirname "$NODE_BIN")"
ORCA_DIR="$(dirname "$ORCA_BIN")"
is_executable_file "$NODE_DIR/npm" || { echo "npm not found next to $NODE_BIN" >&2; exit 1; }
PATH="$NODE_DIR:$PATH" "$NODE_DIR/npm" install --global --prefix "$PREFIX" "$PACKAGE"

CLI="$PREFIX/lib/node_modules/orca-metrics/dist/cli.js"
[ -f "$CLI" ] || { echo "collector not found at $CLI after install" >&2; exit 1; }

mkdir -p "$UNIT_DIR"
cat > "$UNIT_DIR/$UNIT" <<EOF
[Unit]
Description=orca-metrics collector (Prometheus exporter for Orca)
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Type=simple
Environment="PATH=$(unit_escape "$ORCA_DIR"):$(unit_escape "$NODE_DIR"):/usr/local/bin:/usr/bin:/bin"
Environment="ORCA_METRICS_ORCA_BIN=$(unit_escape "$ORCA_BIN")"
ExecStart="$(unit_escape "$NODE_BIN")" "$(unit_arg "$CLI")" serve
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable "$UNIT"
systemctl --user restart "$UNIT"
echo "installed $UNIT_DIR/$UNIT; logs: journalctl --user -u ${UNIT%.service}"
