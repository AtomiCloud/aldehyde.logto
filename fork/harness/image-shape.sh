# shellcheck shell=bash
# Sourced by image-join.sh and image-lookup.sh: what an image in the registry holds.

# Succeeds when the error text of `docker buildx imagetools inspect <ref>` (a file)
# says the reference does not exist. Any other failure (401, 403, timeout, ...) is
# NOT "absent": callers must fail closed on it.
image_error_is_not_found() {
  grep -Fq "$1: not found" "$2" || grep -Eq 'manifest unknown|MANIFEST_UNKNOWN' "$2"
}

# image_state <reference>: returns 0 when the reference exists, 1 when the registry
# says it is absent, 2 on any other error (printed on stderr).
image_state() {
  local err rc=0
  err="$(mktemp)"
  docker buildx imagetools inspect "$1" >/dev/null 2>"$err" || rc=$?
  if [[ "$rc" -eq 0 ]]; then
    rm -f "$err"
    return 0
  fi
  if image_error_is_not_found "$1" "$err"; then
    rm -f "$err"
    return 1
  fi
  cat "$err" >&2
  rm -f "$err"
  return 2
}

# Prints "<platforms>;<attested platforms>;<other descriptors>;<distinct runtime digests>"
# of an image index, for example "linux/amd64,linux/arm64;2;0;2". An attested platform is a runtime
# descriptor that Buildx's attestation manifest points at (annotation
# vnd.docker.reference.type = attestation-manifest and vnd.docker.reference.digest =
# that descriptor's digest). Other descriptors are those that bind to no platform.
# Reads the index JSON on stdin; returns 1 when it is not an index.
image_shape_of_json() {
  jq -er '
    select(.manifests != null) |
    [.manifests[] | select(.platform.os != "unknown")] as $run |
    [.manifests[] | select(.platform.os == "unknown")] as $other |
    [$other[] | select(.annotations["vnd.docker.reference.type"] == "attestation-manifest")
              | .annotations["vnd.docker.reference.digest"]] as $bound |
    ([$run[] | .platform.os + "/" + .platform.architecture] | sort | join(",")) + ";" +
    ([$run[] | select(.digest as $d | $bound | index($d))] | length | tostring) + ";" +
    ([$other[] | select((.annotations["vnd.docker.reference.type"] != "attestation-manifest")
        or ((.annotations["vnd.docker.reference.digest"] as $b | [$run[].digest] | index($b)) == null))]
      | length | tostring) + ";" +
    ([$run[].digest] | unique | length | tostring)
  '
}

# The same for a reference in the registry; returns 1 when it cannot be read.
image_shape() {
  local raw
  raw="$(docker buildx imagetools inspect "$1" --raw 2>/dev/null)" || return 1
  image_shape_of_json <<<"$raw"
}

# image_json_is_whole <label> <wanted platforms> (index JSON on stdin)
# THE validator, used for every check of an image: the sources, the dry-run of the
# join, the read-back and the reuse lookup. Succeeds when the index holds exactly the
# wanted platforms (comma separated), each with its own runtime image (distinct
# digests) and the attestation manifest that names it, and nothing else; otherwise
# prints the reason and returns 1.
image_json_is_whole() {
  local label="$1" want="$2" got platforms attested other distinct count
  got="$(image_shape_of_json)" || {
    echo "$label is not an image index"
    return 1
  }
  IFS=';' read -r platforms attested other distinct <<<"$got"
  count="$(tr ',' '\n' <<<"$want" | grep -c .)"
  [[ "$platforms" == "$want" ]] || {
    echo "$label holds '$platforms', wanted '$want'"
    return 1
  }
  [[ "$distinct" -eq "$count" ]] || {
    echo "$label lists $count platform(s) but only $distinct distinct runtime image(s)"
    return 1
  }
  [[ "$attested" -eq "$count" ]] || {
    echo "$label has $attested platform(s) with an attestation manifest, wanted $count"
    return 1
  }
  [[ "$other" -eq 0 ]] || {
    echo "$label holds $other descriptor(s) that are no platform and no attestation of one"
    return 1
  }
}

# image_is_whole <reference> <wanted platforms>: the validator on a reference.
image_is_whole() {
  local raw
  raw="$(docker buildx imagetools inspect "$1" --raw 2>/dev/null)" || {
    echo "cannot read $1"
    return 1
  }
  image_json_is_whole "$1" "$2" <<<"$raw"
}
