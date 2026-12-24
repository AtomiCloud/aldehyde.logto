# shellcheck shell=bash
# Sourced by image-join.sh and image-lookup.sh: what an image in the registry holds.

# Prints "<platforms>;<attestation manifests>" of an image index, for example
# "linux/amd64,linux/arm64;2". Returns 1 when the reference cannot be read or is not
# an index.
image_shape() {
  local raw
  raw="$(docker buildx imagetools inspect "$1" --raw 2>/dev/null)" || return 1
  jq -er '
    select(.manifests != null) |
    ([.manifests[] | select(.platform.os != "unknown") | .platform.os + "/" + .platform.architecture] | sort | join(",")) +
    ";" + ([.manifests[] | select(.platform.os == "unknown")] | length | tostring)
  ' <<<"$raw"
}

# image_is_whole <reference> <wanted platforms> <least attestation manifests>
# Succeeds when the image index holds exactly those platforms and enough
# attestation manifests; otherwise prints the reason and returns 1.
image_is_whole() {
  local ref="$1" want="$2" least="$3" got
  got="$(image_shape "$ref")" || {
    echo "cannot read $ref as an image index"
    return 1
  }
  [[ "${got%%;*}" == "$want" ]] || {
    echo "$ref holds '${got%%;*}', wanted '$want'"
    return 1
  }
  [[ "${got##*;}" -ge "$least" ]] || {
    echo "$ref holds ${got##*;} attestation manifest(s), wanted at least $least"
    return 1
  }
}
