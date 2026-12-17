#!/usr/bin/env python3
"""R5.3 F3: statistics and verdict for the ORIGINAL criterion from chat-bench2.mjs result files (SEND_FROM=local).
Criterion (unchanged): median send-to-display <= 2000 ms and no run over 5000 ms, sender and recipient on this machine.
A run that timed out or never displayed counts as a failure of the criterion, it is never dropped.
Also reports the diagnostics: sender request duration, commit-to-display (recipient side), sse-to-display."""
import json, math, sys
def q(v, p):
    v = sorted(v); return v[min(len(v) - 1, max(0, math.ceil(p * len(v)) - 1))]
runs = []; csp = []
for f in sys.argv[1:]:
    d = json.load(open(f)); runs += d['runs']; csp += d.get('cspErrors', [])
shown = [r for r in runs if not r.get('error') and r.get('shownMs') is not None]
bad = len(runs) - len(shown)
print(f'runs {len(runs)}, displayed {len(shown)}, timeouts or failed {bad}, csp/cors errors {len(csp)}')
for key, name in [('shownMs', 'send->display (CRITERION)'), ('sendMs', 'sender request duration'), ('afterCommitMs', 'commit->display (diagnostic)'), ('afterSseMs', 'sse->display (diagnostic)')]:
    v = [r[key] for r in shown if r.get(key) is not None]
    if v: print(f'{name:30s} n={len(v)} p50 {q(v,.5):6.0f}  p95 {q(v,.95):6.0f}  max {max(v):6.0f} ms')
v = [r['shownMs'] for r in shown]
over = sum(1 for x in v if x > 5000)
ok = bool(v) and bad == 0 and q(v, .5) <= 2000 and over == 0
print(f'median <= 2000 ms: {bool(v) and q(v,.5) <= 2000};  runs over 5000 ms: {over};  failed runs: {bad}')
print('VERDICT:', 'CRITERION MET' if ok else 'CRITERION NOT MET')
sys.exit(0 if ok else 1)
