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

# Prints "<platforms>;<attested platforms>;<other descriptors>" of an image index,
# for example "linux/amd64,linux/arm64;2;0". An attested platform is a runtime
# descriptor that Buildx's attestation manifest points at (annotation
# vnd.docker.reference.type = attestation-manifest and vnd.docker.reference.digest =
# that descriptor's digest). Other descriptors are those that bind to no platform.
# Returns 1 when the reference cannot be read or is not an index.
image_shape() {
  local raw
  raw="$(docker buildx imagetools inspect "$1" --raw 2>/dev/null)" || return 1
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
      | length | tostring)
  ' <<<"$raw"
}

# image_is_whole <reference> <wanted platforms>
# Succeeds when the image index holds exactly those platforms (comma separated),
# every one with its own attestation manifest, and nothing else; otherwise prints the
# reason and returns 1.
image_is_whole() {
  local ref="$1" want="$2" got platforms attested other count
  got="$(image_shape "$ref")" || {
    echo "cannot read $ref as an image index"
    return 1
  }
  IFS=';' read -r platforms attested other <<<"$got"
  count="$(tr ',' '\n' <<<"$want" | grep -c .)"
  [[ "$platforms" == "$want" ]] || {
    echo "$ref holds '$platforms', wanted '$want'"
    return 1
  }
  [[ "$attested" -eq "$count" ]] || {
    echo "$ref has $attested platform(s) with an attestation manifest, wanted $count"
    return 1
  }
  [[ "$other" -eq 0 ]] || {
    echo "$ref holds $other descriptor(s) that are no platform and no attestation of one"
    return 1
  }
}
