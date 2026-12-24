#!/usr/bin/env bash
# Joins the amd64 and arm64 images of the product, each pushed by digest without a
# tag, into ONE manifest list and tags it. Prints `digest=sha256:...` on stdout.
#
# Order, so a wrong input never gets a tag:
#   1. prove both digests (image-shape.sh): each must be an image index holding exactly the wanted
#      platform (amd64 digest = linux/amd64, arm64 digest = linux/arm64) and the
#      attestation manifest that names its digest (what Buildx attaches for provenance and
#      SBOM; the content of those documents is not read), nothing else;
#   2. refuse when any target tag already exists, or when the registry cannot say
#      (only "not found" counts as absent; a tag is never moved here);
#   3. build the combined list as a dry run and validate it with the same validator
#      the lookup and the read-back use (two sources that hold one runtime image
#      under two platform labels fail here);
#   4. create all tags in ONE command;
#   5. read them back: one digest for every tag, a list of exactly
#      linux/amd64 and linux/arm64, one attestation manifest per platform.
#
# If step 4 or 5 fails the tags may be half written (the tags are separate writes
# even inside one command). They did not exist before, so there is no earlier digest
# to put back. A rerun is safe and never moves a tag: image-lookup.sh accepts one
# surviving tag that is a whole two-platform index and image-promote.sh restores only
# the missing alias; a malformed tag, or two tags with different digests, stops the
# run and needs the wrong package version deleted in the registry (package rights).
#
# Usage: fork/harness/image-join.sh <registry-image> <amd64-digest> <arm64-digest> <tag-ref>...
#   tag-ref is a full reference such as ghcr.io/atomicloud/aldehyde.logto:sha-<sha>
set -euo pipefail

fail() {
  echo "image-join: $*" >&2
  exit 1
}

[[ $# -ge 4 ]] || fail "usage: image-join.sh <registry-image> <amd64-digest> <arm64-digest> <tag-ref>..."
readonly image="$1" amd64="$2" arm64="$3"
shift 3
tags=("$@")

for digest in "$amd64" "$arm64"; do
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "invalid digest '$digest'"
done
[[ "$amd64" != "$arm64" ]] || fail "the amd64 and arm64 digests are the same"
for tag in "${tags[@]}"; do
  [[ "$tag" == "${image}:"* ]] || fail "tag '$tag' is not in ${image}"
done

# shellcheck source=fork/harness/image-shape.sh
source "$(dirname "${BASH_SOURCE[0]}")/image-shape.sh"

prove() {
  local reason
  reason="$(image_is_whole "$1" "$2")" || fail "$reason"
}

prove "${image}@${amd64}" "linux/amd64"
prove "${image}@${arm64}" "linux/arm64"

# Only a registry answer of "not found" counts as absent; any other error stops here.
for tag in "${tags[@]}"; do
  state=0
  image_state "$tag" || state=$?
  case "$state" in
    1) ;;
    0) fail "tag $tag already exists; refusing to move it" ;;
    *) fail "cannot tell whether tag $tag exists; refusing to write" ;;
  esac
done

tag_args=()
for tag in "${tags[@]}"; do tag_args+=(--tag "$tag"); done

# Build the combined list WITHOUT writing it (dry run) and run the same validator on it
# that the lookup and the read-back use: exactly amd64 and arm64, two different runtime
# images, one attestation manifest each, nothing else. Only then are tags written.
combined="$(docker buildx imagetools create --dry-run "${tag_args[0]}" "${tag_args[1]}" "${image}@${amd64}" "${image}@${arm64}")" ||
  fail "cannot build the combined list"
reason="$(image_json_is_whole "the combined list" "linux/amd64,linux/arm64" <<<"$combined")" || fail "$reason"

docker buildx imagetools create "${tag_args[@]}" "${image}@${amd64}" "${image}@${arm64}"

readback_failed() {
  echo "image-join: READ-BACK FAILED: $*" >&2
  echo "image-join: tags written: ${tags[*]}; none existed before, so nothing to put back." >&2
  echo "image-join: rerun: a whole surviving tag is reused and the missing alias restored;" >&2
  echo "image-join: a malformed tag or conflicting digests stop the rerun (delete that version)." >&2
  exit 1
}

first=""
for tag in "${tags[@]}"; do
  actual="$(docker buildx imagetools inspect "$tag" --format '{{json .Manifest}}' | jq -er '.digest')" ||
    readback_failed "cannot read $tag"
  [[ -n "$first" ]] || first="$actual"
  [[ "$actual" == "$first" ]] || readback_failed "$tag points at $actual, not $first"
done
reason="$(image_is_whole "${image}@${first}" "linux/amd64,linux/arm64")" || readback_failed "$reason"
echo "digest=${first}"
