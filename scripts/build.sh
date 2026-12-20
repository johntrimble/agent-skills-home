#!/usr/bin/env bash
# Stage skills from skills/ into dist/, and optionally sync them into the
# distribution repo.
#
#   build.sh build [name...]   stage into dist/<name>
#   build.sh sync  [name...]   stage, then mirror into $DIST_REPO/skills/<name>
#
# No names = every skill under skills/.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/skills"
DIST="$ROOT/dist"
DIST_REPO="${DIST_REPO:-$ROOT/agent-skills}"

cmd="${1:-build}"; shift || true
case "$cmd" in build|sync) ;; *) echo "usage: $0 build|sync [skill...]" >&2; exit 2 ;; esac

if [ $# -gt 0 ]; then
    names=("$@")
else
    names=()
    for d in "$SRC"/*/; do [ -d "$d" ] && names+=("$(basename "$d")"); done
fi
[ ${#names[@]} -gt 0 ] || { echo "no skills found in $SRC" >&2; exit 0; }

if [ "$cmd" = sync ] && [ ! -d "$DIST_REPO/.git" ]; then
    echo "distribution repo not found at $DIST_REPO (run: make clone)" >&2
    exit 1
fi

for name in "${names[@]}"; do
    dir="$SRC/$name"
    out="$DIST/$name"
    [ -f "$dir/skill/SKILL.md" ] || { echo "$name: missing skill/SKILL.md" >&2; exit 1; }

    echo "==> $name"
    rm -rf "$out"
    mkdir -p "$out"
    cp -a "$dir/skill/." "$out/"

    # Optional build step: any executable. Writes its outputs into $OUT_DIR.
    if [ -e "$dir/build" ]; then
        [ -x "$dir/build" ] || { echo "$name: build is not executable" >&2; exit 1; }
        (cd "$dir" && OUT_DIR="$out" SKILL_NAME="$name" ./build)
    fi

    if [ "$cmd" = sync ]; then
        # --delete: this repo owns the whole target directory for skills it builds.
        mkdir -p "$DIST_REPO/skills/$name"
        rsync -a --delete "$out/" "$DIST_REPO/skills/$name/"
        echo "    synced -> ${DIST_REPO#$ROOT/}/skills/$name"
    fi
done
