#!/usr/bin/env bash
# Run as a disposable desktop user under X11 with an empty HOME and an installed package.
set -euo pipefail
if [[ ${1:-} == --existing ]]; then
  shift
  original=$(cat "$HOME/recall-original.sha256")
  sha256sum -c "$HOME/recall-original.sha256"
  sample=${original#*  }
else
  if [[ -e "$HOME/.local/share/Recall/recall.db" || -e "$HOME/Recall/recall.db" ]]; then
    echo 'Use a fresh test account.' >&2
    exit 1
  fi
  mkdir -p "$HOME/Documents"
  sample=$(mktemp "$HOME/Documents/recall-XXXXXXXX.txt")
  echo "Coverage details for the laptop warranty." > "$sample"
  chmod 444 "$sample"
  original=$(sha256sum "$sample")
fi
if [[ ${1:-} == "" ]]; then exit 2; fi
for run in first restart; do
  start=$(date +%s%3N)
  "$@" > "$HOME/recall-$run.log" 2>&1 &
  app_pid=$!
  for attempt in {1..120}; do
    if curl -fsS 'http://127.0.0.1:8000/health' 2>/dev/null | jq -e '.database == true' >/dev/null && xwininfo -root -tree | grep -i Recall >/dev/null; then break; fi
    kill -0 "$app_pid" || { cat "$HOME/recall-$run.log"; exit 1; }
    sleep 0.5
  done
  curl -fsS http://127.0.0.1:8000/health | jq -e '.database == true' >/dev/null
  xwininfo -root -tree | grep -i Recall
  echo "$run GUI and API ready after $(( $(date +%s%3N) - start )) ms"
  for attempt in {1..60}; do
    if curl -fsSG --data-urlencode "q=laptop warranty" http://127.0.0.1:8000/search | jq -e --arg p "$sample" 'any(.results[]; .local_path == $p)' >/dev/null; then break; fi
    sleep 1
  done
  file_id=$(curl -fsSG --data-urlencode "q=laptop warranty" http://127.0.0.1:8000/search |
    jq -er --arg p "$sample" '.results[] | select(.local_path == $p) | .file_id')
  if [[ -f "$HOME/recall-file-id" ]]; then
    [[ $(cat "$HOME/recall-file-id") == "$file_id" ]]
  else
    echo "$file_id" > "$HOME/recall-file-id"
  fi
  [[ $(sha256sum "$sample") == "$original" ]]
  sleep 3
  ps -u "$(id -un)" -o comm=,rss= | awk 'tolower($1) ~ /^(recall|recall-server)$/ {s+=$2} END {print "Summed app and backend RSS (KiB):", s}'
  # The AppImage extraction launcher has a separate supervisor process.
  desktop_pid=$(ps -u "$(id -un)" -o pid=,stat=,comm=,args= | awk '$2 !~ /^Z/ && $3 == "recall" && $0 !~ /--type=/ {print $1; exit}')
  kill -TERM "$desktop_pid"
  wait "$app_pid" || true
  for attempt in {1..20}; do
    if ! curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then break; fi
    sleep 0.5
  done
  if curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then echo 'Backend still running' >&2; exit 1; fi
done
echo "$original" > "$HOME/recall-original.sha256"
