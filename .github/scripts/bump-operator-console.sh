#!/usr/bin/env bash
# Run from a checkout of redpanda-data/operator-enterprise, inside its nix
# devshell. Bumps the bundled Redpanda Console to the given release (vX.Y.Z):
# the Go backend module, the console chart's appVersion and image, and the
# changelog entries. Prints "bumped" or "skipped" as the last line.
# Regeneration of charts and goldens is left to the caller.
set -euo pipefail

NEW=${1:?usage: bump-operator-console.sh vX.Y.Z}
[[ $NEW =~ ^v3\.[0-9]+\.[0-9]+$ ]] || { echo "not a stable Console 3.x version: $NEW" >&2; exit 1; }

CUR=$(sed -nE 's/.*AppVersion += "(v[0-9.]+)".*/\1/p' charts/console/render.go)
[[ -n $CUR ]] || { echo "AppVersion not found in charts/console/render.go" >&2; exit 1; }
if [[ $NEW == "$CUR" || $(printf '%s\n%s\n' "$CUR" "$NEW" | sort -V | tail -1) == "$CUR" ]]; then
  echo "main is at $CUR, nothing to do for $NEW"; echo skipped; exit 0
fi

# backend is a nested module versioned by pseudo-version of the tagged commit.
SHA=$(git ls-remote https://github.com/redpanda-data/console.git "refs/tags/${NEW}" "refs/tags/${NEW}^{}" \
  | awk '{ sha=$1 } /\^\{\}$/ { peeled=$1 } END { print (peeled != "" ? peeled : sha) }')
[[ $SHA =~ ^[0-9a-f]{40}$ ]] || { echo "tag $NEW not found in redpanda-data/console" >&2; exit 1; }

(cd charts/console && go get "github.com/redpanda-data/console/backend@${SHA}")
(cd charts/console && go mod tidy) && (cd charts/redpanda && go mod tidy) && go work sync

sed -i.bak \
  -e "s/^appVersion: ${CUR}$/appVersion: ${NEW}/" \
  -e "s|image: docker.redpanda.com/redpandadata/console:${CUR}|image: docker.redpanda.com/redpandadata/console:${NEW}|" \
  charts/console/chart/Chart.yaml
sed -i.bak -e "s/AppVersion           = \"${CUR}\"/AppVersion           = \"${NEW}\"/" charts/console/render.go
rm -f charts/console/chart/Chart.yaml.bak charts/console/render.go.bak
grep -q "^appVersion: ${NEW}$" charts/console/chart/Chart.yaml
grep -q "console:${NEW}" charts/console/chart/Chart.yaml
grep -q "\"${NEW}\"" charts/console/render.go

# Drop entries from an earlier, unmerged bump so a rerun doesn't stack them.
grep -l -E 'The default Redpanda Console image is now|The bundled Console subchart now deploys Redpanda Console|Bumped the default Redpanda Console image for' .changes/unreleased/*.yaml 2>/dev/null | xargs -r rm -f

changie new -j charts/console -k Changed \
  -b "The default Redpanda Console image is now ${NEW}." \
  -m Audience=public -m "UpgradeNote=The default Redpanda Console version changes to ${NEW}." --interactive=false
sleep 1
changie new -j charts/redpanda -k Changed \
  -b "The bundled Console subchart now deploys Redpanda Console ${NEW} by default." \
  -m Audience=public -m "UpgradeNote=The default Redpanda Console version changes to ${NEW}." --interactive=false
sleep 1
changie new -j operator -k Changed \
  -b "Bumped the default Redpanda Console image for \`Console\` resources to ${NEW}." \
  -m Audience=public -m "UpgradeNote=The default Redpanda Console version changes to ${NEW}." --interactive=false
echo bumped
