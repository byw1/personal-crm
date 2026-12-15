#!/bin/bash
# One-command install on a Mac (Apple silicon or Intel):
#
#   curl -fsSL https://raw.githubusercontent.com/byw1/personal-crm/main/scripts/mac/install.sh | bash
#
# It downloads its own Node 22 (kept apart from Homebrew, so a `brew upgrade`
# can't break the app), downloads the latest release, builds it, and installs
# a launchd service that starts the CRM at boot and restarts it if it stops.
# Then it opens the CRM in your browser. Running it again updates in place.
#
# Options (environment variables):
#   CRM_REF=v0.2.0 | main | <branch>   what to install (default: newest release)
#   CRM_SERVICE=agent                   start at login instead of at boot (no password)
#   CRM_PORT=3100                       port to listen on
#   CRM_YES=1                           answer yes to every question
set -euo pipefail

REPO="byw1/personal-crm"
NODE_MAJOR=22
INSTALL_DIR="${CRM_INSTALL_DIR:-$HOME/Library/Application Support/personal-crm-app}"
REF="${CRM_REF:-}"

say() { printf '%s\n' "$*"; }
die() { printf '\n✗ %s\n' "$*" >&2; exit 1; }

if [ "$(uname -s)" != "Darwin" ] && [ -z "${CRM_ALLOW_OTHER_OS:-}" ]; then
  die "This installer is for macOS. On Linux, use Docker (see the README)."
fi
case "$(uname -m)" in
  arm64 | aarch64) ARCH=arm64 ;;
  x86_64) ARCH=x64 ;;
  *) die "Unsupported processor: $(uname -m)" ;;
esac
OS=$([ "$(uname -s)" = Darwin ] && echo darwin || echo linux)
command -v curl >/dev/null || die "curl is missing."
command -v tar >/dev/null || die "tar is missing."

mkdir -p "$INSTALL_DIR"
NODE="$INSTALL_DIR/node/bin/node"

# ── Node ──────────────────────────────────────────────────────────────────────
if [ -x "$NODE" ] && "$NODE" -v | grep -q "^v$NODE_MAJOR\."; then
  say "Node $("$NODE" -v) is already here."
else
  say "Downloading Node $NODE_MAJOR…"
  BASE="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
  SUMS="$(curl -fsSL "$BASE/SHASUMS256.txt")"
  FILE="$(printf '%s\n' "$SUMS" | awk '{print $2}' | grep -E "^node-v$NODE_MAJOR\.[0-9.]+-$OS-$ARCH\.tar\.gz$" | head -1)"
  [ -n "$FILE" ] || die "Couldn't find Node $NODE_MAJOR for $OS-$ARCH."
  WANT="$(printf '%s\n' "$SUMS" | awk -v f="$FILE" '$2 == f {print $1}')"
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  curl -fsSL "$BASE/$FILE" -o "$TMP/$FILE"
  if command -v shasum >/dev/null; then GOT="$(shasum -a 256 "$TMP/$FILE" | awk '{print $1}')"
  else GOT="$(sha256sum "$TMP/$FILE" | awk '{print $1}')"; fi
  [ "$GOT" = "$WANT" ] || die "The Node download didn't match its checksum."
  mkdir -p "$TMP/node"
  tar -xzf "$TMP/$FILE" --strip-components=1 -C "$TMP/node"
  rm -rf "$INSTALL_DIR/node"
  mv "$TMP/node" "$INSTALL_DIR/node"
  rm -rf "$TMP"; trap - EXIT
  say "Node $("$NODE" -v) installed."
fi

# ── crmctl, from the release being installed ──────────────────────────────────
HERE="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
ARGS=(install)
[ -n "$REF" ] && ARGS+=(--ref "$REF")
[ "${CRM_SERVICE:-}" = "agent" ] && ARGS+=(--agent)
[ -n "${CRM_PORT:-}" ] && ARGS+=(--port "$CRM_PORT")
[ -n "${CRM_YES:-}" ] && ARGS+=(--yes)
[ -n "${CRM_NO_OPEN:-}" ] && ARGS+=(--no-open)
[ "$OS" != darwin ] && ARGS+=(--no-service)

if [ -n "${CRM_FROM_CHECKOUT:-}" ] && [ -f "$HERE/crmctl.mjs" ]; then
  # Developers: install the working copy this script sits in.
  exec "$NODE" "$HERE/crmctl.mjs" "${ARGS[@]}" --from-dir "$HERE/../.."
fi

CTL="$(mktemp -t crmctl.XXXXXX).mjs"
curl -fsSL "https://raw.githubusercontent.com/$REPO/${REF:-main}/scripts/mac/crmctl.mjs" -o "$CTL" \
  || die "Couldn't download the installer for ${REF:-main}."
exec "$NODE" "$CTL" "${ARGS[@]}"
