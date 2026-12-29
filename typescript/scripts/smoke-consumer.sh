#!/bin/sh
# Clean-consumer smoke test of the packed packages.
#
# Builds every package, packs all of them with scripts/pack-release.sh
# (the tarballs the release workflow publishes), checks them with
# scripts/verify-packages.sh (contents, publint, attw), installs the
# tarballs with npm into a throwaway project outside the workspace, with the
# version of the ocpp-ts SDK that the workspace is tested against, then:
#   1. runs smoke-consumer/smoke.mjs under Node.js and under Bun: it
#      imports every public entry point and writes and reads one record;
#   2. type-checks smoke-consumer/consumer.ts, then consumer-ocpp-ts.ts, with `tsc --noEmit`, once
#      with `moduleResolution: "bundler"` and once with "nodenext".
# No custom export condition is set, so the packages resolve to `dist/`
# exactly as for a published install. Exits non-zero on the first failure.
#
# Run from typescript/: `vp run smoke`. Set SMOKE_KEEP=1 to keep the
# temporary directory for inspection.

set -eu

workspace=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
fixtures="$workspace/scripts/smoke-consumer"
tsc="$workspace/node_modules/typescript/bin/tsc"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/open-ocpp-trace-smoke.XXXXXX")
cleanup() {
  if [ "${SMOKE_KEEP:-}" = 1 ]; then
    echo "smoke: kept $tmp"
  else
    rm -rf -- "$tmp"
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

step() {
  printf '\nsmoke: %s\n' "$1"
}

step "build every package"
(cd "$workspace" && vp run -r pack)

step "pack every package as published"
sh "$workspace/scripts/pack-release.sh" "$tmp/tarballs" core jsonl ocpp-ts

step "verify the tarballs"
sh "$workspace/scripts/verify-packages.sh" "$tmp"/tarballs/*.tgz

step "install the tarballs into a project outside the workspace"
consumer="$tmp/consumer"
mkdir "$consumer"
cp "$fixtures/smoke.mjs" "$fixtures"/consumer*.ts "$fixtures"/tsconfig.*.json "$consumer/"
cat > "$consumer/package.json" <<'EOF'
{
  "name": "open-ocpp-trace-smoke-consumer",
  "private": true,
  "type": "module"
}
EOF
# The peer of ocpp-ts, at the version of its devDependencies.
sdk=$(node -p 'require(process.argv[1]).devDependencies["@open-ocpp-stack/ocpp-ts"]' \
  "$workspace/packages/ocpp-ts/package.json")
(cd "$consumer" && npm install --no-audit --no-fund --ignore-scripts \
  "$tmp"/tarballs/open-ocpp-trace-core-*.tgz \
  "$tmp"/tarballs/open-ocpp-trace-jsonl-*.tgz \
  "$tmp"/tarballs/open-ocpp-trace-ocpp-ts-*.tgz \
  "@open-ocpp-stack/ocpp-ts@$sdk")

step "import every entry point under Node.js"
(cd "$consumer" && node smoke.mjs)

step "import every entry point under Bun"
(cd "$consumer" && bun --no-install smoke.mjs)

for project in bundler nodenext ocpp-ts.bundler ocpp-ts.nodenext; do
  step "type-check a TypeScript consumer (tsconfig.$project.json)"
  (cd "$consumer" && node "$tsc" --project "tsconfig.$project.json")
done

step "passed"
