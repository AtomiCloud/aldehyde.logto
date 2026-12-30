#!/usr/bin/env bash
# Builds the image of this tree and proves the sign-in rules on it (../account-linking.sh). The same image with linking
# switched off must end red, or the green run would prove nothing.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly image="aldehyde-linking-proof-$$-${RANDOM}"
trap 'docker image rm "${image}" >/dev/null 2>&1 || true' EXIT
build=(docker buildx); docker buildx version >/dev/null 2>&1 || build=(nix --extra-experimental-features "nix-command flakes" run nixpkgs#docker-buildx --)
"${build[@]}" build --load -q -t "${image}" "${here}/../../.." || exit 9
OUT="${PWD}/pictures" "${here}/../account-linking.sh" "${image}"; real=$?
PLANT=no-linking "${here}/../account-linking.sh" "${image}" 2>&1 | grep -E 'FAIL|WRONG'; planted="${PIPESTATUS[0]}"
echo "this tree: exit ${real} (must be 0); linking off: exit ${planted} (must be 1)"
[[ "${real}" == 0 && "${planted}" == 1 ]]
