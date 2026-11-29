#!/bin/sh
# Builds the Mac screen helper (macOS 14 or later) with Apple's Swift compiler, from Xcode or its command line tools.
# Without one, Kestrel still works; it just can't see or use the screen.
cd "$(dirname "$0")" || exit 0
skip() { echo "Screen control skipped: $1."; [ -z "${KESTREL_STRICT:-}" ] || exit 1; exit 0; }
xcrun --find swiftc >/dev/null 2>&1 || skip "Apple's command line tools aren't installed"
mkdir -p ../bin
xcrun swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos14.0" -o ../bin/kestrel-helper main.swift look.swift act.swift overlay.swift companion.swift hotkey.swift tray.swift speech.swift box.swift highlight.swift \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker Info.plist || skip "the helper didn't build"
codesign --force --sign - --identifier io.github.sannge.kestrel.helper ../bin/kestrel-helper 2>/dev/null || true
echo "Built the screen helper."
