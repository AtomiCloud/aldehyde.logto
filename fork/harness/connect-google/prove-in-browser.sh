#!/usr/bin/env bash
# Builds the image of this tree and drives a real browser through ACCOUNT_LINK_ONLY (../account-linking/connect-google.mjs).
# The same image with the switch off must end red, and a wrong value of the switch must keep the service from starting.
# Usage: prove-in-browser.sh [--pictures]   (--pictures: print them as base64, for a machine that keeps nothing)
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly image="aldehyde-connect-google-$$-${RANDOM}"
readonly out="$(mktemp -d)"
trap 'docker image rm "${image}" >/dev/null 2>&1 || true; rm -rf "${out}"' EXIT
build=(docker buildx); docker buildx version >/dev/null 2>&1 || build=(nix --extra-experimental-features "nix-command flakes" run nixpkgs#docker-buildx --)
"${build[@]}" build --load -q -t "${image}" "${here}/../../.." || exit 9

starts=0
refuses() {
  # It would wait for a database that is not there, so the time limit is a start
  timeout 60 docker run --rm --network none -e DB_URL=postgres://nobody@127.0.0.1:1/none "${@:2}" --entrypoint node "${image}" --enable-source-maps packages/core/build/index.js >"${out}/start" 2>&1
  local code=$?
  if [[ "${code}" != 0 && "${code}" != 124 ]] && grep -q "Error: $1 must" "${out}/start" && ! grep -q 'secret-value' "${out}/start"; then
    echo "  PASS does not start: $1"
  else
    echo "  FAIL starts, or for another reason (exit ${code}): $1"; tail -5 "${out}/start"; starts=1
  fi
}
rest=(-e ACCOUNT_LINK_APPLICATION_ID=website-app -e ACCOUNT_LINK_RECEIVER_ID=receiver-app -e ACCOUNT_LINK_RETURN_URL=https://site.example.test)
refuses ACCOUNT_LINK_ONLY -e ACCOUNT_LINK_ONLY=github "${rest[@]}"
refuses ACCOUNT_LINK_APPLICATION_ID -e ACCOUNT_LINK_ONLY=google "${rest[@]:2}"
refuses ACCOUNT_LINK_APPLICATION_ID -e ACCOUNT_LINK_ONLY=google "${rest[@]}" -e "ACCOUNT_LINK_APPLICATION_ID=secret-value and more"
refuses ACCOUNT_LINK_RECEIVER_ID -e ACCOUNT_LINK_ONLY=google "${rest[@]:0:2}" "${rest[@]:4}"
refuses ACCOUNT_LINK_RETURN_URL -e ACCOUNT_LINK_ONLY=google "${rest[@]}" -e ACCOUNT_LINK_RETURN_URL=http://secret-value

export SCENARIO=connect-google.mjs
mkdir -p "${out}/pictures"
OUT="${out}/pictures" "${here}/../account-linking.sh" "${image}"; real=$?
PLANT=switch-off timeout 600 "${here}/../account-linking.sh" "${image}" >"${out}/planted" 2>&1; planted=$?
grep -E 'FAIL|WRONG|Error' "${out}/planted" | head -5
if [[ "${1:-}" == --pictures ]]; then
  for file in "${out}"/pictures/*.png; do [[ -e "${file}" ]] || continue; echo "PICTURE $(basename "${file}") $(base64 -w0 "${file}")"; done
fi
echo "this tree: exit ${real} (must be 0); switch off: exit ${planted} (must not be 0); started with a wrong value: ${starts} (must be 0)"
# Red for the right reason: signed in, and there is the account center of upstream
grep -q 'FAIL the page to connect Google is there' "${out}/planted" || { tail -30 "${out}/planted"; echo "switch off: red for another reason"; exit 1; }
[[ "${real}" == 0 && "${planted}" != 0 && "${starts}" == 0 ]]
