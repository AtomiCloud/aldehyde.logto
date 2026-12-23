#!/usr/bin/env bash
# Upgrade the fork to a newer upstream release: a plain `git merge` of its tag.
#
# Usage: fork/upgrade.sh <new-upstream-tag>     # e.g. v1.48.0
#
# On a conflict, resolve it, commit the merge, then run this again: it goes on from there.
# Push the result as a new branch and open a PR. Land it with GitHub's merge commit, never
# squash or rebase: git must remember which upstream release the fork already contains.
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly script_dir
readonly ref_file="${script_dir}/UPSTREAM_REF"

die() { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }
info() { printf '\033[1;36m==\033[0m %s\n' "$*"; }

tag="${1:-}"
[[ -n "${tag}" ]] || die "usage: fork/upgrade.sh <new-upstream-tag>"

# shellcheck source=/dev/null
source "${ref_file}"
cd "${script_dir}/.."
[[ -z "$(git status --porcelain)" ]] || die "working tree not clean; commit first"

info "Fetching upstream (${UPSTREAM_REMOTE})"
git remote get-url upstream >/dev/null 2>&1 || git remote add upstream "${UPSTREAM_REMOTE}"
git fetch upstream "refs/tags/${tag}:refs/tags/${tag}"
commit="$(git rev-parse "refs/tags/${tag}^{commit}")"

info "Merging ${tag} (${commit})"
git merge --no-ff -m "chore: merge upstream ${tag}" "${commit}" \
  || die "resolve the conflicts, commit the merge, then run this again"

if [[ "${UPSTREAM_COMMIT}" != "${commit}" ]]; then
  {
    echo "# Upstream Logto release this fork contains. Updated by fork/upgrade.sh."
    echo "UPSTREAM_REMOTE=${UPSTREAM_REMOTE}"
    echo "UPSTREAM_REF=refs/tags/${tag}"
    echo "UPSTREAM_COMMIT=${commit}"
  } >"${ref_file}"
  git add "${ref_file}"
  git commit -m "chore: pin upstream ${tag}"
fi

info "Installing, building and running the boot-seed suite"
pnpm install --frozen-lockfile
pnpm --filter "@logto/cli..." --filter "@logto/core..." build
bash "${script_dir}/harness/run.sh"
info "Merged ${tag} and verified. Push a new branch and open a PR."
