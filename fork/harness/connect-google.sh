#!/usr/bin/env bash
# Connect Google in the account center (ACCOUNT_LINK_ONLY): the core unit tests of that path, then the attempts against a
# real, seeded Postgres with the role of a tenant. Each rule is then taken out of the built code, one at a time, and the
# tests must end red, or they would prove nothing. The migration goes down and up again and must leave the same schema.
# Requires docker, node and pnpm. Usage: connect-google.sh [--built]   (--built: packages are built already)
set -euo pipefail
command -v pnpm >/dev/null || exec nix --extra-experimental-features "nix-command flakes" shell nixpkgs#nodejs_26 nixpkgs#pnpm_12 -c bash "$0" "$@"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
container="aldehyde-connect-google-$$"
work="$(mktemp -d)"
trap 'docker rm -fv "${container}" >/dev/null 2>&1 || true; rm -rf "${work}"' EXIT
cd "${root}"

if [[ "${1:-}" != "--built" ]]; then
  PUPPETEER_SKIP_DOWNLOAD=1 pnpm install --frozen-lockfile
  pnpm --filter "@logto/core^..." build
fi
pnpm --filter @logto/core exec eslint --ext .ts src/queries src/utils src/errors src/middleware src/index.ts \
  src/oidc/adapter.ts src/oidc/adapter.test.ts src/routes/account-link src/routes/account-link-management.ts \
  src/routes/account-link-management.test.ts src/routes/admin-user src/routes/init.ts
pnpm --filter @logto/schemas exec eslint --ext .ts src alterations/1.47.0-17963471*
pnpm --filter @logto/account exec eslint --ext .ts,.tsx src
pnpm --filter @logto/account exec tsc --noEmit
pnpm --filter @logto/account test
pnpm --filter @logto/core build:test

docker run -d --rm --name "${container}" -e POSTGRES_PASSWORD=postgres -P postgres:17-alpine >/dev/null
port="$(docker inspect --format '{{ (index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort }}' "${container}")"
db="postgresql://postgres:postgres@127.0.0.1:${port}/logto"
for _ in $(seq 1 90); do docker exec "${container}" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
DB_URL="${db}" pnpm cli db seed --dapc >/dev/null

schema() { docker exec "${container}" pg_dump -U postgres --schema-only --restrict-key=same logto; }
alteration() { DB_URL="${db}" pnpm cli db alteration "$@"; }
last_of_upstream=1796347176
schema >"${work}/seeded"
alteration rollback-to-timestamp "${last_of_upstream}"
schema >"${work}/down"
grep -qE 'account_link_|users__identities_google' "${work}/down" && { echo "FAIL: the way back left something"; exit 1; }
alteration deploy 1.47.0
schema >"${work}/up"
diff "${work}/seeded" "${work}/up" || { echo "FAIL: the migrated schema is not the seeded one"; exit 1; }
echo "GOOD: the migration goes down and up"
# Attempts of the version before: no hand-over started them, so none of them can go on, and none may be in the way
psql_q() { docker exec "${container}" psql -qAtU postgres logto -c "$1"; }
last_before_gate=1796347178
alteration rollback-to-timestamp "${last_before_gate}"
psql_q "insert into users (tenant_id, id, primary_email) values ('default', 'link-before', 'before@example.test')"
old="insert into account_link_attempts (tenant_id, id, user_id, session_uid, target, email, code_verification_id"
psql_q "${old}) values ('default', 'before-open', 'link-before', 'one', 'google', 'before@example.test', 'c1')"
written="now(), now(), now(), now()"
psql_q "${old}, notice_at, code_verified_at, social_verified_at, committed_at) values ('default', 'before-link', 'link-before', 'two', 'google', null, 'c2', ${written})"
psql_q "${old}, notice_at, code_verified_at, social_verified_at, committed_at, acknowledged_at) values ('default', 'before-done', 'link-before', 'three', 'google', null, 'c3', ${written}, now())"
# The address of a link of before is not known, so a link that nobody has acknowledged stops the change, and nothing is changed
psql_q "update users set primary_email = 'later@example.test' where id = 'link-before'"
schema >"${work}/before-links"
if alteration deploy 1.47.0 >"${work}/refused" 2>&1; then echo "FAIL: it went up with a link that is not acknowledged"; exit 1; fi
grep -q '1 account link(s) are not acknowledged yet' "${work}/refused" || { echo "FAIL: red for another reason"; tail -20 "${work}/refused"; exit 1; }
schema | diff "${work}/before-links" - || { echo "FAIL: the refused change left something"; exit 1; }
[[ "$(psql_q "select string_agg(id, ' ' order by id) from account_link_attempts")" == "before-done before-link before-open" ]] || { echo "FAIL: the refused change took a row"; exit 1; }
psql_q "update account_link_attempts set acknowledged_at = now() where id = 'before-link'"
echo "GOOD: a link that is not acknowledged stops the change, and nothing is changed"
alteration deploy 1.47.0
[[ "$(psql_q "select string_agg(id || ':' || coalesce(notice_email, '-'), ' ' order by id) from account_link_attempts")" == "before-done:- before-link:-" ]] ||
  { echo "FAIL: the attempts of the version before"; psql_q "select * from account_link_attempts"; exit 1; }
schema | diff "${work}/seeded" - || { echo "FAIL: with rows, the migrated schema is not the seeded one"; exit 1; }
# On the way back the address of a link that waits would be lost
psql_q "${old}, code_verified_at, social_verified_at, committed_at, notice_email) values ('default', 'new-link', 'link-before', 'four', 'google', null, 'c4', now(), now(), now(), 'got-the-code@example.test')"
if alteration rollback-to-timestamp "${last_before_gate}" >"${work}/refused" 2>&1; then echo "FAIL: it went down with a link that is not acknowledged"; exit 1; fi
[[ "$(psql_q "select notice_email from account_link_attempts where id = 'new-link'")" == "got-the-code@example.test" ]] || { echo "FAIL: the way back took an address"; exit 1; }
psql_q "delete from users where id = 'link-before'"
echo "GOOD: attempts of the version before are over, its links stay, and the way back loses no address"
bash fork/harness/connect-google/index-build.sh --built

cd packages/core
export NODE_OPTIONS="--experimental-vm-modules --max_old_space_size=4096"
pnpm exec jest --runInBand build/queries/user build/errors build/middleware build/utils/account-link \
  build/libraries build/routes build/oidc/adapter build/oidc/init
export ACCOUNT_LINK_ATTEMPT_TEST_DB_URL="${db}" ACCOUNT_LINK_LAUNCH_TEST_DB_URL="${db}"
database_test="build/queries/account-link-attempts.database.test.js"
launch_test="build/queries/account-link-launches.database.test.js"
pnpm exec jest --runInBand "${database_test}" "${launch_test}"
# Postgres writes a refused row into its log: the digest of the key, never the ID that the service sent
docker logs "${container}" >"${work}/log" 2>&1
grep -qE 'DETAIL: +Key \(tenant_id, sha256' "${work}/log" || { echo "FAIL: no refused write in the log of Postgres, so it proves nothing"; exit 1; }
if grep -E 'sub-(race|sign-up|taken|of-two|back|é|Case|space)' "${work}/log"; then echo "FAIL: a Google ID is in the log of Postgres"; exit 1; fi
echo "GOOD: no Google ID in the log of Postgres"

# plant <what> <file> <sed script> <test>: the test must be red with this change
planted=0 wrong=0
plant() {
  cp "$2" "${work}/kept"
  sed -i -E "$3" "$2"
  if cmp -s "$2" "${work}/kept"; then echo "FAIL: nothing was planted for: $1"; wrong=$((wrong + 1)); return; fi
  if timeout 300 pnpm exec jest --runInBand --forceExit "$4" >"${work}/planted" 2>&1; then echo "FAIL: green without: $1"; wrong=$((wrong + 1)); cp "${work}/kept" "$2"; return; fi
  # Red because a test failed, not because the file can not be read any more
  grep -qE '^Tests: +[0-9]+ failed.* passed' "${work}/planted" || { tail -40 "${work}/planted"; echo "FAIL: broken by: $1"; wrong=$((wrong + 1)); cp "${work}/kept" "$2"; return; }
  echo "red without: $1 ($(grep -E '^Tests:' "${work}/planted"))"
  cp "${work}/kept" "$2"
  planted=$((planted + 1))
}
source "${root}/fork/harness/connect-google/planted.sh"
[[ "${wrong}" == 0 ]] || { echo "FAIL: ${wrong} of the planted faults are not as they must be, ${planted} are"; exit 1; }
echo "GOOD: green as it is, red without each of ${planted} rules"
