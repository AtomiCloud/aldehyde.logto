#!/usr/bin/env bash
# Looks up the two commit-specific tags of the product image in the registry and
# prints `digest=`, `sha_digest=` and `fork_digest=` lines (for $GITHUB_OUTPUT).
# An absent tag gives an empty value; two tags with different digests, or any
# registry error other than "not found", or an existing image that is not a whole
# two-platform index, exit non-zero (fail closed).
#
# Usage: fork/harness/image-lookup.sh <registry-image> <fork-tag> <commit-sha>
set -euo pipefail

readonly image="${1:?usage: image-lookup.sh <registry-image> <fork-tag> <commit-sha>}"
readonly fork_tag="${2:?fork tag}"
readonly sha="${3:?commit sha}"

# shellcheck source=fork/harness/image-shape.sh
source "$(dirname "${BASH_SOURCE[0]}")/image-shape.sh"

lookup_tmp="$(mktemp -d)"
trap 'rm -r "$lookup_tmp"' EXIT

lookup_digest() {
  if docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' > "$lookup_tmp/manifest.json" 2> "$lookup_tmp/error.log"; then
    jq -er '.digest | select(test("^sha256:[0-9a-f]{64}$"))' "$lookup_tmp/manifest.json"
  elif grep -Fq "$1: not found" "$lookup_tmp/error.log" || grep -Eq 'manifest unknown|MANIFEST_UNKNOWN' "$lookup_tmp/error.log"; then
    return 0
  else
    cat "$lookup_tmp/error.log" >&2
    return 1
  fi
}

sha_digest="$(lookup_digest "${image}:sha-${sha}")"
fork_digest="$(lookup_digest "${image}:${fork_tag}")"
if [[ -n "$sha_digest" && -n "$fork_digest" && "$sha_digest" != "$fork_digest" ]]; then
  echo "commit-specific tags disagree; refusing to overwrite either" >&2
  exit 1
fi
# An existing image is reused, given its missing alias and promoted, so it must be the
# whole image: an index of exactly linux/amd64 and linux/arm64 with their attestations.
# A malformed one stops the run; it is never skipped over or rebuilt over.
for existing in "$sha_digest" "$fork_digest"; do
  [[ -z "$existing" ]] && continue
  reason="$(image_is_whole "${image}@${existing}" "linux/amd64,linux/arm64" 2)" || {
    echo "existing image is not whole, refusing to reuse it: $reason" >&2
    exit 1
  }
done
echo "digest=${sha_digest:-$fork_digest}"
echo "sha_digest=$sha_digest"
echo "fork_digest=$fork_digest"
