#!/usr/bin/env bash
# The images in compose.example.yml. Runs in scripts/lint. Would catch
#  - a database tag that moves to another Debian release: its glibc sorts text
#    differently, which breaks the text indexes of an existing installation;
#  - an app image that release.yml does not publish.
#
#   scripts/compose-example_test.sh [compose file]
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
file=${1:-$root/compose.example.yml}
fail=0

images=$(sed -nE 's/^ *image: *([^ ]+).*/\1/p' "$file")
published=$(sed -nE 's/^ *([^ ]+\/vimmary):latest$/\1/p' "$root/.github/workflows/release.yml")

# expect <name> <pattern the one matching image has to match> <which images>
expect() {
  local name=$1 want=$2 found
  found=$(grep -E "$3" <<<"$images")
  if [[ "$found" =~ $want ]]; then
    echo "ok   $name"
  else
    echo "FAIL $name: ${found:-no such image}"
    fail=1
  fi
}

expect "the database image is a pinned Debian 12 tag" \
  '^pgvector/pgvector:[0-9]+\.[0-9]+\.[0-9]+-pg16-bookworm$' '^pgvector/'
expect "the app image is the one a release publishes" \
  "^${published:?}:[^[:space:]]+\$" '/vimmary:'
exit $fail
