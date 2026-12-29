#!/usr/bin/env bash
#
# Everything about signing the Mac app with an Apple Developer ID, so macOS
# opens it without a warning. The walkthrough is docs/mac-signing.md.
#
# On your own Mac, once:
#   signing.sh request            make a private key and the request to upload to Apple
#   signing.sh finish CERT.cer    pack Apple's answer and save it as GitHub secrets
#
# In CI:
#   signing.sh import             put the certificate in a throwaway keychain
#   signing.sh check              prove both the certificate and notarizing work
#   signing.sh notarize FILE      send a .dmg or .zip to Apple and wait for the answer
#
# Environment for CI (GitHub secrets):
#   MAC_CERT_P12, MAC_CERT_PASSWORD
#   APP_STORE_CONNECT_KEY_ID, APP_STORE_CONNECT_ISSUER_ID, APP_STORE_CONNECT_KEY
#     (the same three the iPhone app's TestFlight upload uses; a Team key)
#   or, instead of those, NOTARY_APPLE_ID, NOTARY_TEAM_ID, NOTARY_PASSWORD

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="${SIGNING_DIR:-$HOME/Developer ID for personal-crm}"
TMP="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"

say() { printf '%s\n' "$*"; }
die() {
  if [ -n "${GITHUB_ACTIONS:-}" ]; then say "::error::$*"; else say "$*" >&2; fi
  exit 1
}

# ─── On your Mac ────────────────────────────────────────────────────────────

request() {
  mkdir -p "$WORK" && chmod 700 "$WORK"
  if [ -f "$WORK/private.key" ]; then
    say "Using the key already in $WORK"
  else
    (umask 077 && openssl genrsa -out "$WORK/private.key" 2048 2>/dev/null)
  fi
  openssl req -new -key "$WORK/private.key" -out "$WORK/request.certSigningRequest" \
    -subj "/CN=Developer ID/C=US"
  say "Made: $WORK/request.certSigningRequest"
  say
  say "Next, at https://developer.apple.com/account/resources/certificates/add"
  say "  1. Pick Developer ID Application, then Continue."
  say "  2. If asked for an intermediary, pick G2 Sub-CA."
  say "  3. Upload request.certSigningRequest and download the certificate."
  say "  4. Run: $0 finish ~/Downloads/developerID_application.cer"
  if command -v open >/dev/null; then open "$WORK"; fi
}

finish() {
  local cer="${1:-}" pem p12 password legacy=()
  [ -f "$cer" ] || die "Give the certificate you downloaded: $0 finish ~/Downloads/developerID_application.cer"
  [ -f "$WORK/private.key" ] || die "No private key in $WORK. Run '$0 request' first, on this Mac."
  pem="$WORK/certificate.pem"
  p12="$WORK/certificate.p12"
  openssl x509 -inform DER -in "$cer" -out "$pem" 2>/dev/null || openssl x509 -in "$cer" -out "$pem"

  openssl x509 -in "$pem" -noout -subject | grep -q 'Developer ID Application' ||
    die "That's not a Developer ID Application certificate. Pick that type on Apple's page."
  [ "$(openssl x509 -in "$pem" -noout -pubkey)" = "$(openssl pkey -in "$WORK/private.key" -pubout)" ] ||
    die "That certificate was made from a different request. Upload the one in $WORK."

  password="$(openssl rand -hex 24)"
  # macOS can't read the newer encryption OpenSSL 3 uses unless asked not to.
  if openssl pkcs12 -help 2>&1 | grep -q -- '-legacy'; then legacy=(-legacy); fi
  (umask 077 && P12_PASSWORD="$password" openssl pkcs12 -export ${legacy[@]+"${legacy[@]}"} \
    -inkey "$WORK/private.key" -in "$pem" -out "$p12" -passout env:P12_PASSWORD)

  if [ "${SIGNING_NO_UPLOAD:-0}" != 1 ] && command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
    local repo
    repo="$(cd "$HERE" && gh repo view --json nameWithOwner --jq .nameWithOwner)"
    base64 <"$p12" | gh secret set MAC_CERT_P12 --repo "$repo"
    printf '%s' "$password" | gh secret set MAC_CERT_PASSWORD --repo "$repo"
    say "Saved MAC_CERT_P12 and MAC_CERT_PASSWORD on $repo."
  else
    (umask 077 && base64 <"$p12" >"$WORK/MAC_CERT_P12.txt" && printf '%s' "$password" >"$WORK/MAC_CERT_PASSWORD.txt")
    say "Add these two as repository secrets on GitHub (Settings → Secrets and variables → Actions)."
    say "Each file's name is the secret's name, and what's inside is its value:"
    say "  $WORK/MAC_CERT_P12.txt"
    say "  $WORK/MAC_CERT_PASSWORD.txt"
    say "Delete both files afterwards."
  fi
  say "Keep $WORK somewhere safe: the private key can't be downloaded again."
}

# ─── CI ─────────────────────────────────────────────────────────────────────

identity() {
  security find-identity -v -p codesigning "$@" | sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -1
}

import_cert() {
  [ -n "${MAC_CERT_P12:-}" ] || die "The MAC_CERT_P12 secret isn't set. See docs/mac-signing.md."
  local kc="$TMP/signing.keychain-db" p12="$TMP/cert.p12" pw id
  pw="$(openssl rand -hex 16)"
  printf '%s' "$MAC_CERT_P12" | base64 --decode >"$p12" || die "MAC_CERT_P12 isn't base64."
  security create-keychain -p "$pw" "$kc"
  security set-keychain-settings -lut 21600 "$kc"
  security unlock-keychain -p "$pw" "$kc"
  security import "$p12" -P "${MAC_CERT_PASSWORD:-}" -A -t cert -f pkcs12 -k "$kc" ||
    die "The certificate didn't open. Is MAC_CERT_PASSWORD the one that goes with MAC_CERT_P12?"
  rm -f "$p12"
  # Apple's certificate in between, without which macOS calls ours invalid.
  if curl -fsSL --retry 3 https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer -o "$TMP/g2.cer"; then
    security import "$TMP/g2.cer" -k "$kc" >/dev/null 2>&1 || true
  fi
  security set-key-partition-list -S apple-tool:,apple: -k "$pw" "$kc" >/dev/null
  # shellcheck disable=SC2046 # one word per keychain
  security list-keychains -d user -s "$kc" $(security list-keychains -d user | tr -d '"')
  id="$(identity "$kc")"
  [ -n "$id" ] || die "No valid Developer ID Application certificate in MAC_CERT_P12 (it may have expired)."
  say "Signing as: $id"
  if [ -n "${GITHUB_ENV:-}" ]; then say "CODESIGN_IDENTITY=$id" >>"$GITHUB_ENV"; fi
}

# Fills AUTH with how notarytool signs in; fails if nothing is set.
notary_auth() {
  AUTH=()
  if [ -n "${APP_STORE_CONNECT_KEY:-}" ]; then
    [ -n "${APP_STORE_CONNECT_KEY_ID:-}" ] && [ -n "${APP_STORE_CONNECT_ISSUER_ID:-}" ] ||
      die "APP_STORE_CONNECT_KEY needs APP_STORE_CONNECT_KEY_ID and APP_STORE_CONNECT_ISSUER_ID too."
    local key="$TMP/AuthKey_$APP_STORE_CONNECT_KEY_ID.p8"
    (umask 077 && printf '%s\n' "$APP_STORE_CONNECT_KEY" >"$key")
    AUTH=(--key "$key" --key-id "$APP_STORE_CONNECT_KEY_ID" --issuer "$APP_STORE_CONNECT_ISSUER_ID")
  elif [ -n "${NOTARY_APPLE_ID:-}" ]; then
    AUTH=(--apple-id "$NOTARY_APPLE_ID" --team-id "${NOTARY_TEAM_ID:-}" --password "${NOTARY_PASSWORD:-}")
  else
    return 1
  fi
}

field() { /usr/bin/plutil -extract "$2" raw -o - "$1" 2>/dev/null || true; }

notarize() {
  local file="$1" out="$TMP/notary.json" status id
  notary_auth || die "Nothing to notarize with: set the APP_STORE_CONNECT_* secrets. See docs/mac-signing.md."
  # Apple's answer is in the output; the exit code alone doesn't say "Invalid".
  xcrun notarytool submit "$file" "${AUTH[@]}" --wait --timeout 40m --output-format json >"$out" || cat "$out"
  status="$(field "$out" status)"
  id="$(field "$out" id)"
  say "Apple says: ${status:-no answer} ${id:+($id)}"
  if [ "$status" != Accepted ]; then
    [ -z "$id" ] || xcrun notarytool log "$id" "${AUTH[@]}" || true
    die "Apple didn't notarize $(basename "$file"). The reasons are above."
  fi
}

# Signs and notarizes a tiny program: the whole path in a couple of minutes.
check() {
  local id dir="$TMP/signing-check"
  id="${CODESIGN_IDENTITY:-$(identity)}"
  [ -n "$id" ] || die "No certificate. Run '$0 import' first."
  rm -rf "$dir" && mkdir -p "$dir"
  printf 'int main(void) { return 0; }\n' | cc -x c - -o "$dir/hello"
  codesign --force --timestamp --options runtime --sign "$id" "$dir/hello"
  codesign --verify --strict --verbose=2 "$dir/hello"
  ditto -c -k "$dir/hello" "$dir/hello.zip"
  notarize "$dir/hello.zip"
  local ends
  ends="$(security find-certificate -c "$id" -p | openssl x509 -noout -enddate | cut -d= -f2)"
  say "Signing and notarizing both work. The certificate ends on $ends."
}

case "${1:-}" in
  request) request ;;
  finish) finish "${2:-}" ;;
  import) import_cert ;;
  check) check ;;
  notarize)
    [ -f "${2:-}" ] || die "Give the file to notarize."
    notarize "$2"
    ;;
  *)
    sed -n '3,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
