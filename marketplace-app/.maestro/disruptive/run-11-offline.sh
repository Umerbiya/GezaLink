#!/usr/bin/env bash
# Runs Flow 11 with the phone really offline. Needs the test phone attached over USB (adb keeps working with Wi-Fi off).
# Once the flow turns airplane mode on (a Samsung keeps Wi-Fi up in airplane mode), this also turns Wi-Fi off. A trap puts
# Wi-Fi and airplane mode back whatever happens. Mobile data is left alone (it was already off on the test phone).
set -uo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PATH:$HOME/.maestro/bin"
DEVICE="${ANDROID_SERIAL:-R8YX81NWVTE}"
adb -s "$DEVICE" get-state >/dev/null
WIFI_WAS="$(adb -s "$DEVICE" shell settings get global wifi_on | tr -d '\r')"
RUN="qa-artifacts/run-$(date +%Y%m%d-%H%M%S)-flow11"; mkdir -p "$RUN"
restore() {
  adb -s "$DEVICE" shell settings put global airplane_mode_on 0 >/dev/null 2>&1
  [ "$WIFI_WAS" = "1" ] && adb -s "$DEVICE" shell svc wifi enable
}
trap restore EXIT
maestro --device "$DEVICE" test .maestro/disruptive/11-offline-error-state.yaml --test-output-dir "$RUN" > "$RUN/console.log" 2>&1 &
MP=$!
for _ in $(seq 1 90); do
  if [ "$(adb -s "$DEVICE" shell settings get global airplane_mode_on | tr -d '\r')" = "1" ]; then
    adb -s "$DEVICE" shell svc wifi disable; break
  fi
  sleep 1
done
wait "$MP"; STATUS=$?
cat "$RUN/console.log"; echo "flow 11 exit=$STATUS  evidence=$RUN"
exit "$STATUS"
