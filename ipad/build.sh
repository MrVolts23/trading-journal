#!/bin/bash
# Builds the iPad app. Run on the Mac (needs Xcode and Node).
#
#   ipad/build.sh sim                 build for the iPad simulator
#   ipad/build.sh device TEAMID       build for a real iPad, signed with your Apple developer team
#   ipad/build.sh install TEAMID      build, then install on the connected iPad
#
# Nothing here touches the Mac app, its data, or frontend/dist: the iPad build has its own folders
# (ipad/TradingJournal/web, ipad/TradingJournal/engine.js, ipad/build).
set -euo pipefail
cd "$(dirname "$0")"
MODE="${1:-sim}"
TEAM="${2:-${DEVELOPMENT_TEAM:-}}"
OUT="$PWD/build"

if pgrep -f "release.sh" >/dev/null 2>&1; then
  echo "release.sh is running. Wait for the Mac release to finish, then run this again." >&2
  exit 1
fi

node build-web.mjs

COMMON=(-project TradingJournal.xcodeproj -scheme TradingJournal -configuration Debug -derivedDataPath "$OUT")
case "$MODE" in
  sim)
    xcodebuild "${COMMON[@]}" -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
    echo "Built: $OUT/Build/Products/Debug-iphonesimulator/Trading Journal.app"
    ;;
  device|install)
    if [ -z "$TEAM" ]; then echo "Give your Apple developer Team ID: ipad/build.sh $MODE TEAMID" >&2; exit 1; fi
    xcodebuild "${COMMON[@]}" -destination 'generic/platform=iOS' -allowProvisioningUpdates DEVELOPMENT_TEAM="$TEAM" build
    APP="$OUT/Build/Products/Debug-iphoneos/Trading Journal.app"
    echo "Built: $APP"
    if [ "$MODE" = install ]; then
      DEVICE="${IPAD_ID:-$(xcrun devicectl list devices 2>/dev/null | awk '/iPad/ && !/unavailable/ && /(available|connected)/ {for (i=1;i<=NF;i++) if ($i ~ /^[0-9A-F]{8}-[0-9A-F-]{27}$/) {print $i; exit}}')}"
      if [ -z "$DEVICE" ]; then echo "No connected iPad found. Set IPAD_ID to its identifier (xcrun devicectl list devices)." >&2; exit 1; fi
      xcrun devicectl device install app --device "$DEVICE" "$APP"
      echo "Installed on iPad $DEVICE"
    fi
    ;;
  *) echo "Unknown mode: $MODE (use sim, device or install)" >&2; exit 1 ;;
esac
