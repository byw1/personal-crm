#!/usr/bin/env bash
#
# Build the Mac app and a drag-to-Applications disk image. Run on a Mac with
# Xcode (or the Command Line Tools), Node 22 and pnpm.
#
#   apps/mac/scripts/build.sh
#     → apps/mac/build/<Name>.app
#     → apps/mac/build/<slug>-<version>-<arch>.dmg
#
# The app is self-contained: Node.js and the built CRM are inside it, so the
# person installing it needs nothing else. The name, slug and repo come from
# packages/brand.
#
# Environment (all optional):
#   VERSION              default: version in the root package.json
#   BUILD_NUMBER         default: 1
#   SKIP_SERVER=1        reuse build/server from the last run (Swift-only changes)
#   CODESIGN_IDENTITY    "Developer ID Application: …"; default signs ad hoc
#                        and doesn't notarize. A Developer ID build always
#                        notarizes, so it also needs APP_STORE_CONNECT_KEY_ID,
#                        _ISSUER_ID and _KEY (see signing.sh and docs/mac-signing.md)

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MAC_DIR="$(cd "$HERE/.." && pwd)"
REPO="$(cd "$MAC_DIR/../.." && pwd)"
OUT="$MAC_DIR/build"
CACHE="$OUT/cache"

ARCH="$(uname -m)"
VERSION="${VERSION:-$(node -p "require('$REPO/package.json').version")}"
BUILD_NUMBER="${BUILD_NUMBER:-1}"
NODE_MAJOR="${NODE_MAJOR:-22}"
# Must never change: macOS ties login items, permissions and updates to it.
BUNDLE_ID="com.personal-crm.mac"
export MACOSX_DEPLOYMENT_TARGET=13.0

case "$ARCH" in
  arm64) NODE_ARCH=arm64 ;;
  x86_64) NODE_ARCH=x64 ;;
  *) echo "Unsupported architecture: $ARCH" >&2; exit 1 ;;
esac

step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
mkdir -p "$OUT" "$CACHE"
RUNTIME="$OUT/runtime-$ARCH"

# ─── Node.js ────────────────────────────────────────────────────────────────
fetch_node() {
  step "Node.js $NODE_MAJOR ($NODE_ARCH)"
  local base="https://nodejs.org/dist/latest-v$NODE_MAJOR.x" sums file
  sums="$(curl -fsSL "$base/SHASUMS256.txt")"
  file="$(echo "$sums" | awk '{print $2}' | grep -E "^node-v[0-9.]+-darwin-$NODE_ARCH\.tar\.gz$" | head -1)"
  [ -n "$file" ] || { echo "No Node.js download for darwin-$NODE_ARCH" >&2; exit 1; }
  [ -f "$CACHE/$file" ] || curl -fsSL "$base/$file" -o "$CACHE/$file"
  (cd "$CACHE" && echo "$sums" | grep " $file\$" | shasum -a 256 -c -)
  rm -rf "$RUNTIME/node" && mkdir -p "$RUNTIME/node/bin"
  tar -xzf "$CACHE/$file" -C "$CACHE"
  local dir="$CACHE/${file%.tar.gz}"
  cp "$dir/bin/node" "$RUNTIME/node/bin/node"
  cp "$dir/LICENSE" "$RUNTIME/node/LICENSE"
}

# ─── The CRM server ─────────────────────────────────────────────────────────
bundle_server() {
  step "Server"
  # Build in a clean copy so pruning dev dependencies never touches the
  # developer's own checkout.
  local stage="$OUT/stage"
  rm -rf "$stage" && mkdir -p "$stage"
  rsync -a "$REPO/" "$stage/" \
    --exclude .git --exclude node_modules --exclude .next --exclude dist \
    --exclude '*.tsbuildinfo' --exclude apps/mac --exclude .data
  (
    cd "$stage"
    pnpm install --frozen-lockfile
    pnpm build
    # Drop build-only dependencies (TypeScript, test runners, drizzle-kit…).
    pnpm install --prod --frozen-lockfile --config.confirmModulesPurge=false
  )
  rm -rf "$OUT/server"
  rsync -a "$stage/" "$OUT/server/" \
    --exclude .github --exclude docs --exclude scripts/mac \
    --exclude 'apps/web/.next/cache' --exclude '/apps/*/test' --exclude '/packages/*/test' \
    --exclude '*.tsbuildinfo'
  rm -rf "$stage"
  trim_server "$OUT/server"
  test -f "$OUT/server/packages/db/dist/migrate.js"
  test -d "$OUT/server/apps/web/.next"
  test -f "$OUT/server/apps/web/.next/jobs/jobs.mjs"
  test -f "$OUT/server/apps/web/node_modules/next/dist/bin/next"
}

# Build-only tools that pnpm keeps in its store even after a --prod install.
# `next start` with next.config.mjs needs no SWC compiler (about 120 MB). The
# CI self-test starts the trimmed server, so anything wrongly removed shows.
trim_server() {
  local store="$1/node_modules/.pnpm" before after
  before="$(du -sm "$1" | cut -f1)"
  (
    cd "$store"
    rm -rf @next+swc-* typescript@* prettier@* drizzle-kit@* esbuild@* @esbuild+* \
      @esbuild-kit+* rolldown@* @rolldown+* vite@* vitest@* @vitest+* tsx@*
  )
  # Links left pointing at what was removed.
  find "$1" -type l ! -exec test -e {} \; -delete
  after="$(du -sm "$1" | cut -f1)"
  echo "Trimmed the server from ${before} MB to ${after} MB"
}

# The SQLite driver is native: it must load with the bundled Node.
check_sqlite() {
  step "SQLite driver ($ARCH)"
  (cd "$OUT/server/packages/db" && "$RUNTIME/node/bin/node" -e "
    const D = require('better-sqlite3');
    const db = new D(':memory:');
    console.log('better-sqlite3 loads; SQLite', db.prepare('select sqlite_version() v').get().v);
  ")
}

brand() { (cd "$OUT/server" && "$RUNTIME/node/bin/node" --input-type=module -e "import { BRAND } from './packages/brand/dist/index.js'; console.log(BRAND['$1'])"); }

# ─── The app ────────────────────────────────────────────────────────────────
build_app() {
  NAME="$(brand name)"
  SLUG="$(brand slug)"
  local repo tagline exe commit
  repo="$(brand repo)"
  tagline="$(brand tagline)"
  exe="$(echo "$NAME" | tr -cd '[:alnum:]')"
  commit="$(git -C "$REPO" rev-parse HEAD 2>/dev/null || true)"
  APP="$OUT/$NAME.app"
  step "$NAME.app ($ARCH, $VERSION)"

  swift build -c release --package-path "$MAC_DIR"
  local bin
  bin="$(swift build -c release --package-path "$MAC_DIR" --show-bin-path)/CRMMac"

  rm -rf "$APP"
  mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
  cp "$bin" "$APP/Contents/MacOS/$exe"
  local esc_tagline="${tagline//&/&amp;}"
  sed -e "s|__NAME__|$NAME|g" -e "s|__EXECUTABLE__|$exe|g" -e "s|__BUNDLE_ID__|$BUNDLE_ID|g" \
    -e "s|__VERSION__|$VERSION|g" -e "s|__BUILD__|$BUILD_NUMBER|g" -e "s|__SLUG__|$SLUG|g" \
    -e "s|__REPO__|$repo|g" -e "s|__TAGLINE__|$esc_tagline|g" -e "s|__COMMIT__|$commit|g" \
    "$MAC_DIR/Resources/Info.plist" >"$APP/Contents/Info.plist"
  plutil -lint "$APP/Contents/Info.plist"
  make_icon "$APP/Contents/Resources/AppIcon.icns"
  cp -R "$RUNTIME" "$APP/Contents/Resources/runtime"
  cp -R "$OUT/server" "$APP/Contents/Resources/server"
  EXE="$exe"
}

make_icon() {
  local iconset="$CACHE/AppIcon.iconset" src="$MAC_DIR/Resources/AppIcon.png"
  rm -rf "$iconset" && mkdir -p "$iconset"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$src" --out "$iconset/icon_${size}x${size}.png" >/dev/null
    sips -z "$((size * 2))" "$((size * 2))" "$src" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
  done
  iconutil -c icns "$iconset" -o "$1"
}

# ─── Signing ────────────────────────────────────────────────────────────────
sign_app() {
  if [ -z "${CODESIGN_IDENTITY:-}" ]; then
    step "Signing ad hoc (set CODESIGN_IDENTITY for a Developer ID build)"
    codesign --force --deep --sign - "$APP"
    return
  fi
  step "Signing with $CODESIGN_IDENTITY"
  local sign=(codesign --force --timestamp --options runtime --sign "$CODESIGN_IDENTITY")
  # Every Mach-O file inside must be signed, innermost first.
  while IFS= read -r -d '' file; do
    if file -b "$file" | grep -q 'Mach-O'; then
      if [ -x "$file" ] && file -b "$file" | grep -q 'executable'; then
        "${sign[@]}" --entitlements "$MAC_DIR/Resources/Runtime.entitlements" "$file"
      else
        "${sign[@]}" "$file"
      fi
    fi
  done < <(find "$APP/Contents/Resources" -type f \( -perm -u+x -o -name '*.dylib' -o -name '*.node' -o -name '*.so' \) -print0)
  "${sign[@]}" --entitlements "$MAC_DIR/Resources/App.entitlements" "$APP"
  codesign --verify --strict --deep "$APP"
}

# ─── Disk image ─────────────────────────────────────────────────────────────
make_dmg() {
  DMG="$OUT/$SLUG-$VERSION-$ARCH.dmg"
  step "Disk image → $(basename "$DMG")"
  rm -f "$DMG"
  # The branded window: background, icon size and positions, written into the
  # image's .DS_Store by appdmg (no Finder scripting, so it works in CI).
  local spec="$CACHE/appdmg.json"
  cat >"$spec" <<JSON
{
  "title": "$NAME",
  "icon": "$APP/Contents/Resources/AppIcon.icns",
  "background": "$MAC_DIR/Resources/dmg/background.png",
  "icon-size": 112,
  "window": { "size": { "width": 660, "height": 420 } },
  "format": "ULFO",
  "contents": [
    { "x": 170, "y": 200, "type": "file", "path": "$APP" },
    { "x": 490, "y": 200, "type": "link", "path": "/Applications" }
  ]
}
JSON
  if ! npx --yes appdmg@0.6.6 "$spec" "$DMG"; then
    echo "appdmg failed; making a plain disk image instead"
    plain_dmg
  fi
  if [ -n "${CODESIGN_IDENTITY:-}" ]; then
    codesign --force --timestamp --sign "$CODESIGN_IDENTITY" "$DMG"
  fi
  # Notarized or not at all: macOS blocks a signed app Apple hasn't checked
  # just as firmly as an unsigned one, so half of it would be a trap.
  if [ -n "${CODESIGN_IDENTITY:-}" ]; then
    step "Notarizing"
    "$HERE/signing.sh" notarize "$DMG"
    staple "$DMG"
    # What a person's Mac will decide when they open the download.
    spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG"
    spctl --assess --type execute --verbose=2 "$APP"
  fi
}

# Attach Apple's answer to the file, so it opens without internet too. It can
# take Apple a minute to publish it.
staple() {
  local attempt
  for attempt in 1 2 3 4 5; do
    xcrun stapler staple "$1" && return
    [ "$attempt" = 5 ] || sleep $((attempt * 15))
  done
  echo "Couldn't staple $1" >&2
  exit 1
}

plain_dmg() {
  local staging="$CACHE/dmg" attempt
  rm -rf "$staging" "$DMG" && mkdir -p "$staging"
  ditto "$APP" "$staging/$NAME.app"
  ln -s /Applications "$staging/Applications"
  for attempt in 1 2 3 4 5; do
    if hdiutil create -volname "$NAME" -srcfolder "$staging" -ov -format ULFO "$DMG" >/dev/null; then
      break
    fi
    [ "$attempt" = 5 ] && { echo "hdiutil create failed 5 times" >&2; exit 1; }
    echo "hdiutil create failed (attempt $attempt); retrying…"
    sleep $((attempt * 10))
  done
  rm -rf "$staging"
}

[ -x "$RUNTIME/node/bin/node" ] || fetch_node
if [ "${SKIP_SERVER:-0}" != 1 ] || [ ! -d "$OUT/server" ]; then
  bundle_server
fi
check_sqlite
build_app
sign_app
make_dmg
# For CI: where the app and its executable are.
# Quoted for `source` (the app name has a space).
{
  printf 'APP_PATH=%q\n' "$APP"
  printf 'APP_EXE=%q\n' "$APP/Contents/MacOS/$EXE"
  printf 'DMG_PATH=%q\n' "$DMG"
} >"$OUT/paths.env"
du -sh "$APP" "$DMG"
