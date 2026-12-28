#!/bin/sh
# The version.json beside dist/pal.apk (docs/android.md): its version is the commit count, its notes the
# last commits that touched the app, each with the count it came in at.
set -e
cd "$(dirname "$0")"
n=$(git rev-list --count HEAD)
notes=$(git log -20 --format='%H %s' -- . ':!version-json.sh' | while read -r sha text; do printf '%s\t%s\n' "$(git rev-list --count "$sha")" "$text"; done |
  jq -Rnc '[inputs | split("\t") | { v: (.[0] | tonumber), text: (.[1:] | join(" ")) }]')
jq -nc --argjson v "$n" --arg sha "$( (sha256sum 2>/dev/null || shasum -a 256) < dist/pal.apk | cut -d' ' -f1)" --argjson size "$(wc -c < dist/pal.apk)" --argjson notes "$notes" \
  '{ versionCode: $v, versionName: "0.\($v)", apk: "/app/pal.apk", sha256: $sha, size: $size, notes: $notes }'
