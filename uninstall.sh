#!/bin/bash
# install.sh で入れたものを取り除く。launchd の登録とアプリを消す。
# トークンと設定 (~/.config/cc-dashboard/) は残す。何度実行してもよい。
set -euo pipefail

LABEL="dev.chan-to-yare.server"
DOMAIN="gui/$(id -u)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
APP="$HOME/Applications/Chan to Yare.app"
BUNDLE_ID="com.ryoma0219.chan-to-yare"

say() { printf '==> %s\n' "$*"; }

if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
  say "stop the server"
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
fi
rm -f "$PLIST"

if pgrep -f "Chan to Yare.app/Contents/MacOS/ChanToYare" >/dev/null; then
  say "quit the app"
  osascript -e "quit app id \"$BUNDLE_ID\"" || true
  for _ in $(seq 1 20); do pgrep -f "Chan to Yare.app/Contents/MacOS/ChanToYare" >/dev/null || break; sleep 0.25; done
fi
# アプリが消えればログイン項目も働かなくなる
rm -rf "$APP"

# VS Code・Cursor の拡張を外す (入っていなければ何もしない)
for cli in "$(command -v code 2>/dev/null || true)" \
  "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
  "$(command -v cursor 2>/dev/null || true)" \
  "/Applications/Cursor.app/Contents/Resources/app/bin/cursor"; do
  [[ -n "$cli" && -x "$cli" ]] || continue
  if "$cli" --list-extensions 2>/dev/null | grep -qx 'chan-to-yare.companion'; then
    say "remove the editor extension with $cli"
    "$cli" --uninstall-extension chan-to-yare.companion >/dev/null 2>&1 || true
  fi
done

say "uninstalled. トークンと設定は ~/.config/cc-dashboard/ に残しています"
