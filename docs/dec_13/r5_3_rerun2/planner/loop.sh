#!/bin/bash
cd /home/omar/Desktop/Project/GezaLink/propertylink/packages/api
export DATABASE_URL=postgresql://postgres:devpassword@localhost:55433/r53_plan
OUT=/tmp/claude-1000/s/858635593579/scratchpad/plan
for i in $(seq 1 8); do
  echo "run $i start $(date -u +%T)" >> $OUT/summary.txt
  pnpm exec vitest run .db.test.ts > $OUT/run-$i.txt 2>&1
  echo "run $i exit $? $(grep -E 'Tests ' $OUT/run-$i.txt | tail -1 | sed 's/\x1b\[[0-9;]*m//g')" >> $OUT/summary.txt
  if grep -q "to contain 'listings_live" $OUT/run-$i.txt; then echo "PLAN FAILURE in run $i" >> $OUT/summary.txt; break; fi
done
echo done >> $OUT/summary.txt
