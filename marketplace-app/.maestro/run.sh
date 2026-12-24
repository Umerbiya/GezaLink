#!/usr/bin/env bash
# Run the GezaLink Maestro suite on the connected physical Android device, sequentially.
#   .maestro/run.sh                 # default suite (read-only flows)
#   .maestro/run.sh disruptive      # flows that change device state (airplane mode), run on their own
# Evidence (junit report, console log, screenshots, failure artefacts): qa-artifacts/run-<timestamp>/
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PATH:$HOME/.maestro/bin"
DEVICE="${ANDROID_SERIAL:-R8YX81NWVTE}"
adb -s "$DEVICE" get-state >/dev/null   # fail fast if the phone is not attached/authorised
if adb -s "$DEVICE" shell dumpsys telephony.registry | grep -q 'mCallState=[12]'; then
  echo "A phone call is in progress on $DEVICE: not running." >&2; exit 2
fi
TARGET=".maestro"; [ "${1:-}" = "disruptive" ] && TARGET=".maestro/disruptive"
RUN="qa-artifacts/run-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$RUN"
maestro --device "$DEVICE" test "$TARGET" --format junit --output "$RUN/report.xml" --test-output-dir "$RUN" 2>&1 | tee "$RUN/console.log"
