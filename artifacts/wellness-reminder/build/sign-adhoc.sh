#!/bin/sh
# Ad-hoc code signing for the packaged macOS app.
#
# electron-builder skips signing when it finds no Developer ID in the keychain,
# which leaves the bundle carrying the stock Electron linker signature:
# `codesign -dv` reports `Identifier=Electron`, `Info.plist=not bound` and
# `Sealed Resources=none`. macOS attributes notifications by code-signing
# identity, so a bundle whose signature says "Electron" and whose Info.plist is
# not sealed into that signature never registers with Notification Center. The
# app then never appears in System Settings › Notifications, and every
# `new Notification().show()` succeeds silently while nothing is delivered.
#
# Signing ad-hoc (`--sign -`) needs no certificate. `--deep` walks the nested
# frameworks and helper apps in the right order and gives each one the
# identifier from its own Info.plist, which is what the runtime expects — do
# not pass --identifier here, overriding the framework identifiers breaks the
# helper processes and the app exits on launch.
set -eu

APP="$1"

if [ ! -d "$APP" ]; then
  echo "sign-adhoc: no app bundle at $APP" >&2
  exit 1
fi

codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

echo "sign-adhoc: signed $APP as $(codesign -dv "$APP" 2>&1 | sed -n 's/^Identifier=//p')"
