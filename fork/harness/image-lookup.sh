#!/usr/bin/env bash
# Looks up the two commit-specific tags of the product image in the registry and
# prints `digest=`, `sha_digest=` and `fork_digest=` lines (for $GITHUB_OUTPUT).
# An absent tag gives an empty value; two tags with different digests, or any
# registry error other than "not found", exit non-zero (fail closed).
#
# Usage: fork/harness/image-lookup.sh <registry-image> <fork-tag> <commit-sha>
set -euo pipefail

readonly image="${1:?usage: image-lookup.sh <registry-image> <fork-tag> <commit-sha>}"
readonly fork_tag="${2:?fork tag}"
readonly sha="${3:?commit sha}"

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
echo "digest=${sha_digest:-$fork_digest}"
echo "sha_digest=$sha_digest"
echo "fork_digest=$fork_digest"
