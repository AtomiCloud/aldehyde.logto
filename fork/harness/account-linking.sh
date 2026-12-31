#!/usr/bin/env bash
# One person, two ways to sign in: proves on a built image which account opens when somebody uses an e-mail code and
# Google, in both orders, with a stand-in for Google (its real names, inside a docker network that has no way out).
# The image, its sign-in page and its Google connector are the real ones; only Google itself is not.
#
# Usage:
#   fork/harness/account-linking.sh <image-ref>
#   PLANT=no-linking fork/harness/account-linking.sh <image-ref>   # planted failure: must end red
#   SCENARIO=connect-google.mjs fork/harness/account-linking.sh <image-ref>   # ACCOUNT_LINK_ONLY; PLANT=switch-off must end red
# Env (optional): OUT (folder for the pictures, default: a temporary one)
set -euo pipefail

readonly image="${1:?usage: fork/harness/account-linking.sh <image-ref>}"
readonly here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly name="aldehyde-linking-$$-${RANDOM}"
readonly database_url="postgres://postgres:postgres@database:5432/logto"
readonly work="$(mktemp -d)"
readonly out="${OUT:-${work}/pictures}"
readonly m2m_id="aldehyde-linking"
readonly m2m_secret="aldehyde-linking-probe-only"
readonly scenario="${SCENARIO:-drive.mjs}"
switch=()
endpoint=http://auth.example.test:3001
browser_network=(--network "${name}")
service_network=(--network "${name}" --network-alias auth.example.test)
standin_alias=()
if [[ "${scenario}" == connect-google.mjs ]]; then
  # The account page signs in with crypto.subtle, which a browser gives to https and to localhost only. So the service and
  # the browser share the network of the stand-ins, where the service is localhost, also after it was stopped.
  endpoint=http://localhost:3001
  browser_network=(--network "container:${name}-google")
  service_network=("${browser_network[@]}")
  standin_alias=(--network-alias auth.example.test)
fi
if [[ "${scenario}" == connect-google.mjs && "${PLANT:-}" != switch-off ]]; then
  switch=(-e ACCOUNT_LINK_ONLY=google -e ACCOUNT_LINK_APPLICATION_ID=website-app -e "ACCOUNT_LINK_RECEIVER_ID=${m2m_id}"
    -e ACCOUNT_LINK_RETURN_URL=https://site.example.test/profile)
fi

fail() { printf 'FAIL %s\n' "$*" >&2; exit 1; }
cleanup() {
  docker rm -f -v "${name}-core" "${name}-google" "${name}-database" >/dev/null 2>&1 || true
  docker network rm "${name}" >/dev/null 2>&1 || true
  docker image rm "${name}" >/dev/null 2>&1 || true
  rm -rf "${work}" || true
}
trap cleanup EXIT

mkdir -p "${out}" "${work}/tls"
chmod 777 "${out}"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=stand-in' \
  -addext 'subjectAltName=DNS:accounts.google.com,DNS:oauth2.googleapis.com,DNS:openidconnect.googleapis.com,DNS:mail.example.test,DNS:site.example.test' \
  -keyout "${work}/tls/key.pem" -out "${work}/tls/cert.pem" 2>/dev/null
chmod 755 "${work}" "${work}/tls"
chmod 644 "${work}/tls/"*.pem

docker build -q -t "${name}" "${here}/account-linking" >/dev/null
docker network create --internal "${name}" >/dev/null
docker run -d --name "${name}-database" --network "${name}" --network-alias database \
  -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=logto postgres:17-alpine >/dev/null
for _ in $(seq 1 120); do
  docker exec "${name}-database" pg_isready -h 127.0.0.1 -U postgres -d logto >/dev/null 2>&1 && break
  sleep 1
done
docker run -d --name "${name}-google" --network "${name}" -v "${work}/tls:/tls:ro" \
  --network-alias accounts.google.com --network-alias oauth2.googleapis.com \
  --network-alias openidconnect.googleapis.com --network-alias mail.example.test \
  --network-alias control.example.test --network-alias app.example.test \
  --network-alias site.example.test ${standin_alias[@]+"${standin_alias[@]}"} \
  "${name}" node stand-in.mjs >/dev/null

scripts=(--tmpfs /etc/logto/packages/cli/alteration-scripts:uid=10001,gid=10001)
docker run --rm --network "${name}" --user 10001:10001 "${scripts[@]}" -e "DB_URL=${database_url}" \
  --entrypoint npm "${image}" run cli db seed -- --swe >"${work}/seed.log" 2>&1 \
  || { tail -20 "${work}/seed.log" >&2; fail 'the schema seed failed'; }
if [[ "${scenario}" == connect-google.mjs ]]; then
  # The application that hands a user over. Its ID is in the configuration, so it can not be one that the service picks
  docker exec "${name}-database" psql -qU postgres logto -c "insert into applications (tenant_id, id, name, secret, type, oidc_client_metadata)
    values ('default', 'website-app', 'Website', 'internal:none', 'SPA', '{\"redirectUris\":[\"https://site.example.test/callback\"],\"postLogoutRedirectUris\":[]}')"
fi
docker run -d --name "${name}-core" "${service_network[@]}" \
  --user 10001:10001 "${scripts[@]}" -v "${work}/tls:/tls:ro" \
  -e NODE_ENV=production -e NODE_EXTRA_CA_CERTS=/tls/cert.pem -e "DB_URL=${database_url}" \
  -e "ENDPOINT=${endpoint}" \
  -e "SEED_M2M_CLIENT_ID=${m2m_id}" -e "SEED_M2M_CLIENT_SECRET=${m2m_secret}" ${switch[@]+"${switch[@]}"} "${image}" >/dev/null
ready=
for _ in $(seq 1 120); do
  if docker exec "${name}-google" node -e \
    'fetch("http://auth.example.test:3001/oidc/.well-known/openid-configuration").then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' \
    2>/dev/null; then ready=1; break; fi
  sleep 2
done
[[ -n "${ready}" ]] || { docker logs "${name}-core" 2>&1 | tail -30 >&2; fail 'the sign-in service did not start'; }
# no way out: the real Google must not be reachable from in here
docker exec "${name}-google" node -e \
  'require("net").connect({host:"1.1.1.1",port:443,timeout:3000}).on("connect",()=>process.exit(1)).on("error",()=>process.exit(0)).on("timeout",()=>process.exit(0))' \
  || fail 'this network has a way out'

result=0
# The scenario asks with this file for a service that is stopped at once, in the middle of a request, and started again
if [[ "${scenario}" == connect-google.mjs ]]; then
  for _ in $(seq 1 1800); do
    if [[ -e "${out}/stop-the-service" ]]; then
      docker kill "${name}-core" >/dev/null && rm -f "${out}/stop-the-service" && docker start "${name}-core" >/dev/null
      break
    fi
    sleep 0.5
  done &
  watcher=$!
fi
docker run --rm "${browser_network[@]}" --ipc=host -v "${out}:/out" -e "PLANT=${PLANT:-}" \
  -e "M2M_ID=${m2m_id}" -e "M2M_SECRET=${m2m_secret}" "${name}" node "${scenario}" || result=$?
[[ -z "${watcher:-}" ]] || kill "${watcher}" 2>/dev/null || true
# neither the value of a hand-over nor its grant may be in the log of the service: the scenario writes down all it got
if [[ -s "${out}/secrets" ]] && docker logs "${name}-core" 2>&1 | grep -qFf "${out}/secrets"; then
  fail 'the log of the service has a secret'
fi
if [[ "${result}" != 0 ]]; then docker logs "${name}-core" 2>&1 | grep -iE 'error|warn' | tail -15 >&2 || true; fi
exit "${result}"
