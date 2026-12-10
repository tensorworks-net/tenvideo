#!/usr/bin/env bash
# Lets CI (.github/workflows/ci.yml) publish packages to npm by trusted publishing: one command instead of each
# package's settings page. Run it in your own terminal, signed in to npm (npm login), after a new package's first
# publish (npm only trusts packages that exist).
#
#   scripts/trust-ci.sh                 every package in packages/ that is not private
#   scripts/trust-ci.sh @scope/name …   only these
#
# npm asks for two-factor authentication on the first package: open the link it prints, and tick "skip two-factor
# authentication for the next 5 minutes" so the rest go through. npm allows one trusted publisher per package, so a
# package that has one already fails here and is listed at the end: harmless. DRY=1 shows what it would do.
set -uo pipefail
cd "$(dirname "$0")/.."

REPO=${REPO:-tensorworks-net/tenvideo}
WORKFLOW=${WORKFLOW:-ci.yml}

# (npm trust needs npm 11.15 or later)
if node -e 'const [a,b]=process.argv[1].split(".").map(Number);process.exit(a>11||(a===11&&b>=15)?0:1)' "$(npm --version)"; then
  npm_() { npm "$@"; }
else
  npm_() { npx -y npm@latest "$@"; }
fi

if [ $# -gt 0 ]; then
  names=("$@")
else
  names=()
  for dir in packages/*; do
    [ -f "$dir/package.json" ] || continue
    [ "$(node -p "!!require('./$dir/package.json').private")" = true ] && continue
    names+=("$(node -p "require('./$dir/package.json').name")")
  done
fi

failed=()
for name in "${names[@]}"; do
  echo "== $name"
  # (not captured: npm's two-factor prompt needs the terminal)
  if npm_ trust github "$name" --repo "$REPO" --file "$WORKFLOW" --allow-publish --yes ${DRY:+--dry-run}; then
    echo "-> trusts $REPO ($WORKFLOW)"
  else
    failed+=("$name")
  fi
  sleep 2
done

if [ ${#failed[@]} -gt 0 ]; then echo; echo "Not set up (those that trusted a publisher already are fine): ${failed[*]}"; exit 1; fi
echo; echo "Done. Publish once within two days to validate (Actions → CI → Run workflow, or the next v* tag)."
