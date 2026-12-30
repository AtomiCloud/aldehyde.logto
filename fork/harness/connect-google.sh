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
  src/libraries/account-link-notice.ts src/libraries/account-link-notice.test.ts src/routes/account-link src/routes/admin-user src/routes/init.ts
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
grep -qE 'account_link_attempts|users__identities_google' "${work}/down" && { echo "FAIL: the way back left something"; exit 1; }
docker exec "${container}" psql -qU postgres logto -c "insert into users (tenant_id, id, identities) values
  ('default', 'twice-1', '{\"google\":{\"userId\":\"same\"}}'), ('default', 'twice-2', '{\"google\":{\"userId\":\"same\"}}')"
if alteration deploy 1.47.0 >"${work}/refused" 2>&1; then echo "FAIL: the index was made over two users of one Google account"; exit 1; fi
grep -q '1 Google account(s) are linked to more than one user' "${work}/refused" || { cat "${work}/refused"; exit 1; }
# A build that is stopped leaves an invalid index of that name. Here the two users stop it, by hand
index_is() { docker exec "${container}" psql -qAtU postgres logto -c "select indexrelid, indisvalid from pg_index where indexrelid = to_regclass('users__identities_google_user_id')"; }
create="$(sed -n "/create unique index concurrently/,/;/p" "${root}/packages/schemas/alterations/1.47.0-1796347178-add-users-google-identity-unique-index.ts" | sed 's/;.*/;/')"
docker exec "${container}" psql -qU postgres logto -c "${create}" >/dev/null 2>&1 && { echo "FAIL: two users share a Google account, and the index was made"; exit 1; }
[[ "$(index_is)" == *'|f' ]] || { echo "FAIL: no invalid index was planted: $(index_is)"; exit 1; }
docker exec "${container}" psql -qU postgres logto -c "delete from users where id like 'twice-%'"
alteration deploy 1.47.0
[[ "$(index_is)" == *'|t' ]] || { echo "FAIL: the index is still invalid: $(index_is)"; exit 1; }
# Stopped after the index and before the note that the script ran: the valid one stays
alteration rollback-to-timestamp 1796347177
docker exec "${container}" psql -qU postgres logto -c "${create}"
valid="$(index_is)"
alteration deploy 1.47.0
[[ "${valid}" == *'|t' && "$(index_is)" == "${valid}" ]] || { echo "FAIL: a valid index was replaced: ${valid}, $(index_is)"; exit 1; }
schema >"${work}/up"
diff "${work}/seeded" "${work}/up" || { echo "FAIL: the migrated schema is not the seeded one"; exit 1; }
echo "GOOD: the migration goes down and up, stops when two users share a Google account, and gets over an invalid index"

cd packages/core
export NODE_OPTIONS="--experimental-vm-modules --max_old_space_size=4096"
pnpm exec jest --runInBand build/queries/user build/errors build/middleware build/utils/account-link \
  build/libraries build/routes
export ACCOUNT_LINK_TEST_DB_URL="${db}"
database_test="build/queries/account-link-attempts.database.test.js"
pnpm exec jest --runInBand "${database_test}"

# plant <what> <file> <sed script> <test>: the test must be red with this change
planted=0
plant() {
  cp "$2" "${work}/kept"
  sed -i -E "$3" "$2"
  if cmp -s "$2" "${work}/kept"; then echo "FAIL: nothing was planted for: $1"; exit 1; fi
  if timeout 300 pnpm exec jest --runInBand --forceExit "$4" >"${work}/planted" 2>&1; then echo "FAIL: green without: $1"; exit 1; fi
  # Red because a test failed, not because the file can not be read any more
  grep -qE '^Tests: +[0-9]+ failed.* passed' "${work}/planted" || { cat "${work}/planted"; echo "FAIL: broken by: $1"; exit 1; }
  echo "red without: $1 ($(grep -E '^Tests:' "${work}/planted"))"
  cp "${work}/kept" "$2"
  planted=$((planted + 1))
}
source "${root}/fork/harness/connect-google/planted.sh"
echo "GOOD: green as it is, red without each of ${planted} rules"
