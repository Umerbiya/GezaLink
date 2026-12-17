#!/bin/bash
# walk.sh "<name>" x y : tap, wait, record text + error markers + screenshot, back
S=/tmp/claude-1000/s/858635593579/scratchpad; N="$1"; adb shell input tap $2 $3; sleep 4
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
T=$(adb shell cat /sdcard/ui.xml | grep -o 'text="[^"]\+"' | sed 's/text=//' | head -22 | tr '\n' ' ')
E=$(echo "$T" | grep -ioE 'something went wrong|try again|could not|couldn.t|error|unavailable' | head -2 | tr '\n' ',')
echo "[$N] errors:[${E:-none}] :: ${T:0:330}"
adb exec-out screencap -p > "$S/c67/$(echo $N | tr ' &/' '___').png"
adb shell input keyevent 4; sleep 2
