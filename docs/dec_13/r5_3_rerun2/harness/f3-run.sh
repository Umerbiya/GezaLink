#!/usr/bin/env bash
# R5.3 F3: run the ORIGINAL criterion once: gate, 3 batches of 10 sends, gate, statistics. Needs chat-bench2.mjs, its input files (conv.json, stok.txt, lister.pw)
# in the same directory, google-chrome and node 22+. The run is VALID only if both gates pass; otherwise it records NOT VALID and no verdict.
set -u; cd "$(dirname "$0")"; OUT="${OUT:-./f3-out-$(date -u +%Y%m%dT%H%M%SZ)}"; mkdir -p "$OUT"
./f3-network-gate.sh > "$OUT/gate-before.txt" 2>&1 || { echo "NOT VALID: gate before failed"; cat "$OUT/gate-before.txt"; exit 2; }
for n in 1 2 3; do
  ( while :; do echo "$(date -u +%T) $(ssh -o ConnectTimeout=5 "${HOST:-161.97.86.152}" 'cat /proc/loadavg' 2>&1 | cut -d' ' -f1-3)"; sleep 5; done > "$OUT/load-$n.txt" ) & LP=$!
  SEND_FROM=local N=10 GAP_MS=6000 timeout 420 node chat-bench2.mjs > "$OUT/bench-$n.json" 2> "$OUT/bench-$n.err"; kill $LP 2>/dev/null; sleep 10
done
./f3-network-gate.sh > "$OUT/gate-after.txt" 2>&1 || { echo "NOT VALID: gate after failed (the path degraded during the run)"; cat "$OUT/gate-after.txt"; python3 f3-stats.py "$OUT"/bench-*.json > "$OUT/stats-NOT-VALID.txt" 2>&1; exit 3; }
python3 f3-stats.py "$OUT"/bench-*.json | tee "$OUT/stats.txt"; exit ${PIPESTATUS[0]}
