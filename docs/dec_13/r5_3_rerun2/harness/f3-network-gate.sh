#!/usr/bin/env bash
# R5.3 F3: is this machine's path to staging reliable enough to measure the ORIGINAL criterion (sender and recipient on the same machine)?
# Passes only if 30 sequential HTTPS requests to the staging API's /health (new connection each time) all succeed, none takes longer than 1.5 s in total,
# and the median TCP connect is under 0.25 s. Prints the numbers either way and exits 1 on a fail. Read only (GET /health).
set -u
API="${API:-https://api.staging.gezalink.et}"
n=0; fail=0; slow=0; : > /tmp/f3-gate.$$
for i in $(seq 1 30); do
  r=$(curl -s -o /dev/null -m 10 -w "%{http_code} %{time_connect} %{time_appconnect} %{time_total}" "$API/health") || r="000 0 0 10"
  set -- $r; [ "$1" = 200 ] || fail=$((fail+1))
  awk -v t="$4" 'BEGIN{exit !(t>1.5)}' && slow=$((slow+1))
  echo "$2 $3 $4" >> /tmp/f3-gate.$$; sleep 1
done
med=$(awk '{print $1}' /tmp/f3-gate.$$ | sort -n | sed -n 15p); max=$(awk '{print $3}' /tmp/f3-gate.$$ | sort -n | tail -1)
echo "probes 30, failed $fail, over 1.5 s $slow, median connect ${med}s, max total ${max}s"
rm -f /tmp/f3-gate.$$
[ "$fail" -eq 0 ] && [ "$slow" -eq 0 ] && awk -v m="$med" 'BEGIN{exit !(m<0.25)}' && { echo "GATE PASS: the path is reliable enough to measure"; exit 0; }
echo "GATE FAIL: the path is not reliable; do not record an F3 result from here"; exit 1
