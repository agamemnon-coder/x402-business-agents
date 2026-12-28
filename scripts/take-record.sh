#!/usr/bin/env bash
# bash scripts/take-record.sh <folder> <pattern>...: takes a scheduled run's record from the job that made it into this
# checkout, for the job that opens the pull request (agents-nightly.yml, redteam-weekly.yml). That job installs no package;
# what it takes is checked here first: plain files only, each path wholly matching one of the patterns (extended regular
# expressions, named in the workflow), and each file what its name says: one JSON value, JSON lines, UTF-8 text, or an SVG
# that runs and loads nothing. One file that is not: nothing is copied and the run fails. test/record-jobs.test.ts
set -euo pipefail
export LC_ALL=C.UTF-8
refuse() { echo "::error title=The record is refused::$1: nothing was taken"; exit 1; }

from="${1:?a folder}"; shift
[ "$#" -gt 0 ] || refuse "no pattern was given"
[ -d "$from" ] || refuse "there is no record"
[ -z "$(find "$from" -mindepth 1 ! -type f ! -type d -print -quit)" ] || refuse "it holds something that is not a plain file"

files=()
while IFS= read -r -d '' f; do
  known=""
  for p in "$@"; do if [[ "$f" =~ ^($p)$ ]]; then known=1; fi; done
  name="$(printf '%q' "$f")"
  [ -n "$known" ] || refuse "$name is not a file this record carries"
  [ ! -L "$f" ] || refuse "$name is a link in the repository"
  [ "$(stat -c %s "$from/$f")" -le 10000000 ] || refuse "$name is larger than 10 MB"
  iconv -f UTF-8 -t UTF-8 "$from/$f" > /dev/null 2>&1 && tr -d '\000' < "$from/$f" | cmp -s - "$from/$f" || refuse "$name is not text"
  case "$f" in
    *.json) jq -es 'length == 1' "$from/$f" > /dev/null 2>&1 || refuse "$name is not JSON" ;;
    *.jsonl) jq -c . "$from/$f" > /dev/null 2>&1 || refuse "$name is not JSON lines" ;;
    *.svg)
      grep -q '<svg' "$from/$f" || refuse "$name is not an SVG"
      ! tr '\n' ' ' < "$from/$f" | grep -qiE '<script|<foreignObject|<!ENTITY|javascript:|[[:space:]"'"'"'/]on[a-z]+[[:space:]]*=|href[[:space:]]*=[[:space:]]*["'"'"']?[^#"'"'"' ]|@import|url\([^#]' || refuse "$name runs or loads something" ;;
    *.md | *.txt) ;;
    *) refuse "$name is of no kind this record carries" ;;
  esac
  files+=("$f")
done < <(find "$from" -type f -printf '%P\0' | sort -z)
[ "${#files[@]}" -gt 0 ] || refuse "it is empty"

for f in "${files[@]}"; do install -D -m 0644 -- "$from/$f" "$f"; done
echo "The record: ${#files[@]} file(s) checked and taken."
