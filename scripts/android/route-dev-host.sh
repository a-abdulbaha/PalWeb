#!/usr/bin/env bash
set -euo pipefail

# Add a development-only Android Emulator hosts entry so palweb.test resolves
# to the host machine while HTTPS still uses palweb.test for TLS/SNI.
# Requires a rootable Google APIs emulator started with -writable-system.

ADB_BIN="${ADB:-adb}"

devices="$($ADB_BIN devices | awk 'NR > 1 && $2 == "device" { print $1 }')"
device_count="$(printf '%s\n' "$devices" | awk 'NF { n++ } END { print n+0 }')"

if [[ "$device_count" -ne 1 ]]; then
    echo "Expected exactly one connected Android device/emulator; found $device_count." >&2
    echo "Start one rootable emulator and make sure 'adb devices' lists it as device." >&2
    exit 1
fi

serial="$devices"
adb() {
    "$ADB_BIN" -s "$serial" "$@"
}

echo "Requesting emulator root access..."
root_output="$(adb root 2>&1)" || {
    printf '%s\n' "$root_output" >&2
    exit 1
}
printf '%s\n' "$root_output"
if printf '%s' "$root_output" | grep -qiE 'cannot run as root|adbd cannot run'; then
    echo "This system image does not allow adb root. Use a non-Play-Store Google APIs image." >&2
    exit 1
fi

echo "Remounting the emulator system partition..."
adb remount

echo "Adding 10.0.2.2 palweb.test to /system/etc/hosts (if missing)..."
adb shell 'grep -qE "(^|[[:space:]])palweb\.test([[:space:]]|$)" /system/etc/hosts || printf "\\n10.0.2.2 palweb.test\\n" >> /system/etc/hosts'
adb shell 'grep -E "(^|[[:space:]])palweb\.test([[:space:]]|$)" /system/etc/hosts'

echo "Done. The app should keep using https://palweb.test; emulator DNS now targets host loopback."
