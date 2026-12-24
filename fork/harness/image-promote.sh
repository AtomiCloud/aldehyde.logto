#!/usr/bin/env bash
# After an existing commit image was found (and checked to be whole by image-lookup.sh):
# restores a missing commit-specific alias from that digest, and on an explicit release
# promotes the bare upstream version. Never moves a tag that exists: only missing aliases
# are written, and every written tag is read back and must carry the digest.
#
# Env: REGISTRY_IMAGE DIGEST REUSED_DIGEST SHA_DIGEST FORK_DIGEST FORK_TAG VERSION
#      GITHUB_SHA RELEASE (true on a release tag push); GITHUB_STEP_SUMMARY is optional.
set -euo pipefail

: "${REGISTRY_IMAGE:?}" "${DIGEST:?}" "${GITHUB_SHA:?}"
[[ "$DIGEST" =~ ^sha256:[0-9a-f]{64}$ ]] || {
  echo "invalid published digest" >&2
  exit 1
}

promote() {
  local actual
  docker buildx imagetools create --prefer-index=false --tag "$1" "${REGISTRY_IMAGE}@${DIGEST}"
  actual="$(docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' | jq -er '.digest')"
  [[ "$actual" == "$DIGEST" ]] || {
    echo "promotion changed the digest" >&2
    exit 1
  }
}

if [[ -n "${REUSED_DIGEST:-}" ]]; then
  [[ -n "${SHA_DIGEST:-}" ]] || promote "${REGISTRY_IMAGE}:sha-${GITHUB_SHA}"
  [[ -n "${FORK_DIGEST:-}" ]] || promote "${REGISTRY_IMAGE}:${FORK_TAG:?}"
fi
if [[ "${RELEASE:-false}" == true ]]; then
  promote "${REGISTRY_IMAGE}:${VERSION:?}"
  echo "Release alias: ${REGISTRY_IMAGE}:${VERSION}@${DIGEST}" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
fi
