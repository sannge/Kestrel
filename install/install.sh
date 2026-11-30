#!/usr/bin/env bash
# Kestrel for macOS. Installs Kestrel.app to ~/Applications (with a link on the Desktop); the app's code lives
# inside the bundle, so removing the app removes everything but your settings, notes and keychain entries.
#   Install or update:  curl -fsSL https://raw.githubusercontent.com/sannge/Kestrel/main/install/install.sh | bash
#   Uninstall:          curl -fsSL https://raw.githubusercontent.com/sannge/Kestrel/main/install/install.sh | bash -s -- --uninstall
#   Build for a .dmg:   bash install/install.sh --package DIR   (DIR/Kestrel.app with its own Node, nothing installed)
set -euo pipefail
# All in one function, called on the last line: a download cut off midway runs nothing, never a half (like the rm -rf below).
main() {
[ "$(uname -s)" = Darwin ] || { echo "This installer is for macOS. On Windows, use install.ps1."; exit 1; }

PKG=; [ "${1:-}" != --package ] || PKG="${2:?--package needs a folder}"
BUNDLE="${PKG:-$HOME/Applications}/Kestrel.app"
LINK="$HOME/Desktop/Kestrel.app"
DATA="$HOME/Library/Application Support/Kestrel"

stop_running() { # only the Kestrel that wrote instance.json, never an unrelated process that reused its pid
  local pid
  pid=$(sed -n 's/.*"pid":\([0-9]*\).*/\1/p' "$DATA/instance.json" 2>/dev/null || true)
  if [ -n "$pid" ] && ps -p "$pid" -o command= 2>/dev/null | grep -q kestrel; then kill "$pid" 2>/dev/null || true; sleep 1; fi
}

if [ "${1:-}" = --uninstall ]; then
  stop_running
  rm -rf "$BUNDLE"; [ -L "$LINK" ] && rm -f "$LINK"; rm -f ~/Library/LaunchAgents/io.github.sannge.kestrel.plist
  echo "Kestrel is removed. Your settings and history are still in $DATA; delete that folder to remove them too."
  exit 0
fi

NODE=$(command -v node || true)
if [ -z "$NODE" ] || ! "$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)'; then
  echo "Kestrel needs Node.js 22.18 or newer. Install the LTS from https://nodejs.org, then run this again."; exit 1
fi

STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/app"
echo "Downloading Kestrel…"
if [ -n "${KESTREL_ARCHIVE:-}" ]; then tar -xzf "$KESTREL_ARCHIVE" --strip-components=1 -C "$STAGE/app"
else curl -fsSL "https://codeload.github.com/sannge/Kestrel/tar.gz/${KESTREL_REF:-main}" | tar -xzf - --strip-components=1 -C "$STAGE/app"; fi
echo "Installing (a few minutes the first time)…"
(cd "$STAGE/app" && npm ci --omit=dev --no-audit --no-fund --loglevel=error && "$NODE" --disable-warning=ExperimentalWarning scripts/prune-native.ts && sh native/mac/build.sh)

[ -n "$PKG" ] || stop_running
rm -rf "$BUNDLE"; mkdir -p "$BUNDLE/Contents/MacOS" "$BUNDLE/Contents/Resources"
mv "$STAGE/app" "$BUNDLE/Contents/Resources/app"
cp "$BUNDLE/Contents/Resources/app/assets/kestrel.icns" "$BUNDLE/Contents/Resources/kestrel.icns"
VERSION=$("$NODE" -p 'require(process.argv[1]).version' "$BUNDLE/Contents/Resources/app/package.json")
cat > "$BUNDLE/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Kestrel</string>
  <key>CFBundleIdentifier</key><string>io.github.sannge.kestrel</string>
  <key>CFBundleExecutable</key><string>Kestrel</string>
  <key>CFBundleIconFile</key><string>kestrel</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>LSUIElement</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>Kestrel listens when you press the talk key or say "Hey Kestrel".</string>
  <key>NSSpeechRecognitionUsageDescription</key><string>Kestrel turns what you say into text, on this Mac where it can.</string>
</dict></plist>
PLIST
# The .dmg build carries its own Node. Otherwise Finder starts apps with a bare PATH, so the launcher remembers
# this Node and looks in the usual places if it moves.
[ -z "$PKG" ] || cp "$NODE" "$BUNDLE/Contents/Resources/node"
cat > "$BUNDLE/Contents/MacOS/Kestrel" <<LAUNCH
#!/bin/sh
R="\$(dirname "\$0")/../Resources"; N="\$R/node"
[ -x "\$N" ] || N="$NODE"; [ -x "\$N" ] || N=\$(PATH="/opt/homebrew/bin:/usr/local/bin:\$PATH" command -v node)
exec "\$N" --disable-warning=ExperimentalWarning "\$R/app/bin/kestrel.mjs" launch "\$@"
LAUNCH
chmod +x "$BUNDLE/Contents/MacOS/Kestrel"
if [ -n "$PKG" ]; then codesign --force --sign - "$BUNDLE"; echo "Built $BUNDLE"; exit 0; fi
# A link left by an older install may point nowhere now: replace links, never a real file someone put there.
if [ -L "$LINK" ] || [ ! -e "$LINK" ]; then ln -sfn "$BUNDLE" "$LINK"; fi
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$BUNDLE" 2>/dev/null || true

echo "Kestrel $VERSION is installed in ~/Applications and on your Desktop. Sign in from Settings inside the app."
[ -n "${KESTREL_NO_LAUNCH:-}" ] || open "$BUNDLE"
}

main "$@"
