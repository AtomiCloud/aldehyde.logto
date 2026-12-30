#!/usr/bin/env bash
# An account keeps the social login that was linked first, also when two sign-ins link at the same
# moment: the core unit tests of that path, then the query against a real, seeded Postgres.
# The same Postgres test without the row lock must fail, or it would prove nothing.
# Requires docker, node and pnpm. Usage: one-identity.sh [--built]   (--built: packages are built already)
set -euo pipefail
command -v pnpm >/dev/null || exec nix --extra-experimental-features "nix-command flakes" shell nixpkgs#nodejs_26 nixpkgs#pnpm_12 -c bash "$0" "$@"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
container="aldehyde-one-identity-$$"
trap 'docker rm -fv "${container}" >/dev/null 2>&1 || true' EXIT
cd "${root}"

if [[ "${1:-}" != "--built" ]]; then
  PUPPETEER_SKIP_DOWNLOAD=1 pnpm install --frozen-lockfile
  pnpm --filter "@logto/core^..." build
fi
pnpm --filter @logto/core exec eslint --ext .ts \
  src/queries/user.ts src/queries/user-identity.database.test.ts \
  src/errors/RequestError src/routes/experience/classes/experience-interaction.ts \
  src/routes/experience/classes/libraries/profile-validator.ts \
  src/routes/experience/classes/verifications/social-verification.ts
pnpm --filter @logto/core build:test

cd packages/core
export NODE_OPTIONS="--experimental-vm-modules --max_old_space_size=4096"
pnpm exec jest --runInBand build/queries/user build/errors build/libraries/test-account \
  build/routes/experience build/routes/interaction build/routes/account

docker run -d --rm --name "${container}" -e POSTGRES_PASSWORD=postgres -P postgres:17-alpine >/dev/null
port="$(docker inspect --format '{{ (index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort }}' "${container}")"
db="postgresql://postgres:postgres@127.0.0.1:${port}/logto"
for _ in $(seq 1 90); do docker exec "${container}" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
(cd "${root}" && NODE_OPTIONS='' DB_URL="${db}" pnpm cli db seed --dapc >/dev/null)

export USER_IDENTITY_TEST_DB_URL="${db}"
pnpm exec jest --runInBand build/queries/user-identity.database.test.js

query="build/queries/user.js"
cp "${query}" "${query}.kept"
sed -i 's/^\( *\)for update$/\1/' "${query}"
if cmp -s "${query}" "${query}.kept"; then echo "FAIL: the lock was not found, nothing was planted"; exit 1; fi
if pnpm exec jest --runInBand build/queries/user-identity.database.test.js; then
  echo "FAIL: the race test is green without the lock"; exit 1
fi
mv "${query}.kept" "${query}"
echo "GOOD: green with the lock, red without it"
