#!/usr/bin/env bash
# The unique index over Google accounts is made by the real deploy command on a real Postgres while things go wrong: a
# pair that is there, a pair that comes between the count and the build, a build that is ended by the database or killed,
# an index of our name that is not finished or not ours. After each: our own words, no unfinished index, writes work, the
# next deploy ends well. No made-up Google id may be in an output or in the log of Postgres.
# Then each rule is taken out of the built script, one at a time, and the named check must fail.
# Requires docker, node and pnpm. Usage: index-build.sh [--built]   (--built: packages are built already)
set -euo pipefail
command -v pnpm >/dev/null || exec nix --extra-experimental-features "nix-command flakes" shell nixpkgs#nodejs_26 nixpkgs#pnpm_12 -c bash "$0" "$@"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
container="aldehyde-index-build-$$"
work="$(mktemp -d)"
# A later change of the same version is not ours here: it could not run twice, as this script does with the index
readonly later="packages/schemas/alterations-js/1.47.0-1796347179-add-account-link-launches-and-gates.js"
ending() {
  docker rm -fv "${container}" >/dev/null 2>&1 || true
  if [[ -e "${work}/later.js" ]]; then mv "${work}/later.js" "${root}/${later}"; fi
  rm -rf "${work}"
}
trap ending EXIT
cd "${root}"

if [[ "${1:-}" != "--built" ]]; then
  PUPPETEER_SKIP_DOWNLOAD=1 pnpm install --frozen-lockfile
  pnpm --filter "@logto/core^..." build
fi

docker run -d --rm --name "${container}" -e POSTGRES_PASSWORD=postgres -P postgres:17-alpine >/dev/null
port="$(docker inspect --format '{{ (index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort }}' "${container}")"
db="postgresql://postgres:postgres@127.0.0.1:${port}/logto"
for _ in $(seq 1 90); do docker exec "${container}" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
DB_URL="${db}" pnpm cli db seed --dapc >/dev/null
DB_URL="${db}" pnpm cli db alteration rollback-to-timestamp 1796347178 >/dev/null
mv "${later}" "${work}/later.js"

readonly index="users__identities_google_user_id"
readonly script="packages/schemas/alterations-js/1.47.0-1796347178-add-users-google-identity-unique-index.js"
readonly raw_id="made-up-google-id-4711"
sql() { docker exec "${container}" psql -qAtU postgres logto -v ON_ERROR_STOP=1 -c "$1"; }
# The id is put together in the database, so that no statement of this script brings it into a log
add_user() { echo "insert into users (tenant_id, id, identities) values ('default', 'index-$1', jsonb_build_object('google', jsonb_build_object('userId', 'made-up-' || 'google-id-4711')));"; }
state() { sql "select concat(i.indisunique, i.indisvalid, i.indisready, i.indislive) from pg_index i where i.indexrelid = to_regclass('${index}')"; }
oid() { sql "select coalesce(to_regclass('${index}')::oid::text, 'none')"; }

seeded="$(sql "select indexdef from pg_indexes where indexname = '${index}'")"

wrong=0
bad() { echo "  BAD ${scenario}: $1"; wrong=$((wrong + 1)); }
start() {
  scenario="$1"
  sql "delete from users where id like 'index-%'"
  sql "drop index if exists ${index}"
  rewind
}
# As if the script had never been noted
rewind() { sql "update systems set value = jsonb_set(value, '{timestamp}', '1796347177') where key = 'alterationState'"; }
run_deploy() { DB_URL="${db}" pnpm cli db alteration deploy 1.47.0; }
deploy() {
  local code=0
  run_deploy >"${work}/output" 2>&1 || code=$?
  look_at_output
  return "${code}"
}
look_at_output() {
  cat "${work}/output" >>"${work}/all-output"
  ! grep -qiE 'Key \(|already exists|duplicate key|could not create|detail:|originalError' "${work}/output" || bad 'the words of the database are in the output'
}
says() { grep -qF "$1" "${work}/output" || { bad "the output does not say: $1"; tail -15 "${work}/output"; }; }
# After a failure: nothing unfinished, and nobody's write is refused by what was left
is_clean() {
  [[ "$(oid)" == none ]] || bad "an index was left: $(state)"
  sql "$(add_user after-1) $(add_user after-2)" >/dev/null 2>&1 || bad 'a write is refused after the failure'
  sql "delete from users where id like 'index-%'"
}
ends_well() {
  deploy || { bad "the next deploy fails"; tail -15 "${work}/output"; }
  [[ "$(state)" == tttt ]] || bad "the index is not good: $(state)"
  sql "$(add_user good-1)"
  if sql "$(add_user good-2)" >/dev/null 2>&1; then bad 'the index does not refuse the second user'; fi
}

# A session that has written something and does not end yet: a concurrent build waits for it after the count
hold() {
  rm -f "${work}/hold"; mkfifo "${work}/hold"
  docker exec -i "${container}" psql -qAtU postgres logto <"${work}/hold" >"${work}/held" 2>&1 &
  holder=$!
  exec 7>"${work}/hold"
  echo "begin; $* select 'held';" >&7
  for _ in $(seq 1 100); do grep -q held "${work}/held" && return; sleep 0.1; done
  echo "FAIL: the session did not start"; cat "${work}/held"; exit 1
}
release() { echo "commit;" >&7; exec 7>&-; wait "${holder}"; }
# The number of the database session that waits with this statement
waiting() {
  local pid
  for _ in $(seq 1 300); do
    pid="$(sql "select pid from pg_stat_activity where query ilike '%$1%' and wait_event_type = 'Lock' and pid <> pg_backend_pid() limit 1")"
    if [[ -n "${pid}" ]]; then echo "${pid}"; return; fi
    sleep 0.2
  done
  echo "FAIL: nobody waits with: $1" >&2; return 1
}
deploy_behind() { (run_deploy >"${work}/output" 2>&1) & deploying=$!; }
deploy_ends_red() { if wait "${deploying}"; then bad 'the deploy ends well'; fi; look_at_output; }

pair_is_there() {
  start 'a pair is there'
  sql "$(add_user 1) $(add_user 2)"
  if deploy; then bad 'the deploy ends well'; fi
  says '1 Google account(s) are linked to more than one user'
  sql "delete from users where id like 'index-%'"
  is_clean
  ends_well
}
pair_comes_after_the_count() {
  start 'a pair comes after the count'
  hold "$(add_user 1) $(add_user 2)"
  deploy_behind
  waiting 'create unique index concurrently' >/dev/null
  release
  deploy_ends_red
  says 'SQLSTATE 23505'
  sql "delete from users where id like 'index-%'"
  is_clean
  ends_well
}
build_is_ended() {
  start 'the database ends the build'
  hold "$(add_user 1)"
  deploy_behind
  sql "select pg_terminate_backend($(waiting 'create unique index concurrently'))" >/dev/null
  sleep 1
  release
  deploy_ends_red
  says 'SQLSTATE 57P01'
  sql "delete from users where id like 'index-%'"
  is_clean
  ends_well
}
build_and_cleaning_are_ended() {
  start 'the database ends the build and the cleaning'
  hold "$(add_user 1)"
  deploy_behind
  sql "select pg_terminate_backend($(waiting 'create unique index concurrently'))" >/dev/null
  local cleaning
  if cleaning="$(waiting 'drop index concurrently' 2>/dev/null)"; then sql "select pg_terminate_backend(${cleaning})" >/dev/null; else bad 'nothing is cleaned'; fi
  release
  deploy_ends_red
  says "The index ${index} may be there unfinished"
  [[ "$(state)" == tf* ]] || bad "no unfinished index, so this proves nothing: $(state)"
  sql "delete from users where id like 'index-%'"
  ends_well
}
program_is_killed() {
  start 'the program is killed'
  hold "$(add_user 1)"
  setsid bash -c "DB_URL='${db}' exec pnpm cli db alteration deploy 1.47.0" >"${work}/output" 2>&1 &
  deploying=$!
  local pid; pid="$(waiting 'create unique index concurrently')"
  kill -9 -- "-${deploying}"; wait "${deploying}" 2>/dev/null || true
  sql "select pg_terminate_backend(${pid})" >/dev/null
  release
  look_at_output
  [[ "$(state)" == tf* ]] || bad "no unfinished index, so this proves nothing: $(state)"
  sql "delete from users where id like 'index-%'"
  ends_well
}
index_is_not_ready() {
  for flag in indisvalid indisready indislive; do
    start "an index that is not ready (${flag})"
    deploy || bad 'the first deploy fails'
    sql "update pg_index set ${flag} = false where indexrelid = '${index}'::regclass"
    rewind
    ends_well
  done
}
index_is_another() {
  local other
  for other in "create unique index ${index} on users (tenant_id, (identities->'google'->>'userId')) where identities->'google'->>'userId' is not null" \
    "${seeded/CREATE UNIQUE INDEX/CREATE INDEX}"; do
    start "another index of that name: ${other:0:20}"
    sql "${other}"
    local before; before="$(oid)"
    if deploy; then bad 'the deploy ends well'; fi
    says 'is not ours'
    [[ "$(oid)" == "${before}" ]] || bad 'the other index was changed'
  done
}
good_index_stays() {
  start 'a good index stays'
  deploy || bad 'the first deploy fails'
  local before; before="$(oid)"
  rewind
  deploy || bad 'the second deploy fails'
  [[ "$(oid)" == "${before}" && "$(state)" == tttt ]] || bad 'the good index was made again'
}
# The build itself is changed here, to make an index that lets two users share an account
another_is_made() {
  start 'the build makes another index than ours'
  cp "${script}" "${work}/true-build"
  sed -i -E 's/create unique index concurrently/create index concurrently/' "${script}"
  ! cmp -s "${script}" "${work}/true-build" || bad 'the build was not changed'
  if deploy; then bad 'the deploy ends well'; fi
  cp "${work}/true-build" "${script}"
  says 'it is not the one we need'
}
nothing_told() {
  scenario='what is told'
  ! grep -qF "${raw_id}" "${work}/all-output" || bad 'the Google id is in the output of the deploy'
  docker logs "${container}" >"${work}/log" 2>&1
  ! grep -qF "${raw_id}" "${work}/log" || { bad 'the Google id is in the log of Postgres'; grep -F -B1 -A3 "${raw_id}" "${work}/log" | head -8; }
  # Else the log would prove nothing: it does tell of the refused build and the refused write
  [[ "$(grep -cE 'DETAIL: +Key \(tenant_id, ' "${work}/log")" -ge 2 ]] || bad 'the log of Postgres does not show the refusals'
}
all=(pair_is_there pair_comes_after_the_count build_is_ended build_and_cleaning_are_ended program_is_killed index_is_not_ready good_index_stays index_is_another another_is_made nothing_told)
for each in "${all[@]}"; do "${each}"; done
[[ "${wrong}" == 0 ]] || { echo "FAIL: ${wrong} wrong"; exit 1; }
echo "GOOD: ${#all[@]} ways that the index is made or refused"

# plant <what> <sed script> <scenario> <what it must say>
planted=0
plant() {
  cp "${script}" "${work}/kept"
  sed -i -E "$2" "${script}"
  if cmp -s "${script}" "${work}/kept"; then echo "FAIL: nothing was planted for: $1"; exit 1; fi
  local red=
  (wrong=0; "$3"; [[ "${wrong}" == 0 ]]) >"${work}/planted" 2>&1 || red=1
  cp "${work}/kept" "${script}"
  if [[ -z "${red}" ]] || ! grep -qF "$4" "${work}/planted"; then cat "${work}/planted"; echo "FAIL: not red, or for another reason, without: $1"; exit 1; fi
  echo "red without: $1 ($(grep -F "$4" "${work}/planted" | head -1 | cut -c1-120))"
  planted=$((planted + 1))
}
source "${root}/fork/harness/connect-google/index-planted.sh"
echo "GOOD: red without each of ${planted} rules of the build"
