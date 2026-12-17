#!/bin/bash
# usage: seen.sh <marker> <max_seconds>: poll the phone's UI tree until the marker text is visible; print elapsed ms since start
M="$1"; MAX="${2:-40}"; T0=$(date +%s%3N)
while :; do
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml 2>/dev/null | grep -q "$M" && { echo "VISIBLE after $(( $(date +%s%3N)-T0 )) ms (poll start $(date -u +%T.%3N))"; exit 0; }
  [ $(( $(date +%s%3N)-T0 )) -gt $((MAX*1000)) ] && { echo "NOT VISIBLE within ${MAX}s"; exit 1; }
done
