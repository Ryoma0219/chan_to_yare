#!/bin/bash
# Chan to Yare を入れる。clone したフォルダで 1 回実行すれば、
# サーバーが launchd に常駐し、アプリがビルドされて開き、次回ログインから両方が自動で立ち上がる。
#
#   ./install.sh     入れる / 更新する (git pull のあとにもう一度実行する)
#
# 何度実行しても同じ状態になる。clone したフォルダを動かしたら、もう一度実行する。
set -euo pipefail

cd "$(dirname "$0")"
REPO="$(pwd -P)"
LABEL="dev.chan-to-yare.server"
DOMAIN="gui/$(id -u)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/cc-dashboard.log"
TOKEN="$HOME/.config/cc-dashboard/token"
PORT=7878

say() { printf '==> %s\n' "$*"; }
warn() { printf 'warning: %s\n' "$*" >&2; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

# 1. Apple Silicon のみ
[[ "$(uname -m)" == "arm64" ]] || die "Apple Silicon の Mac だけに対応しています (uname -m: $(uname -m))"

# 2. node 20 以上
command -v node >/dev/null || die "node が見つかりません。Node 20 以上を入れてください (https://nodejs.org)"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
(( NODE_MAJOR >= 20 )) || die "Node 20 以上が必要です (今の版: $(node -v))"

# 3. swiftc (アプリのビルドに使う)
command -v swiftc >/dev/null || die "swiftc が見つかりません。xcode-select --install で Xcode Command Line Tools を入れてください"

# 4. gh は無くても続ける (PRs ビューだけ使えない)
if ! command -v gh >/dev/null; then
  warn "gh が見つかりません。PRs ビューを使うには https://cli.github.com から入れて gh auth login してください"
elif ! gh auth status >/dev/null 2>&1; then
  warn "gh にログインしていません。PRs ビューを使うには gh auth login してください"
fi

# 5. launchd に渡す node の実体と PATH
# nodenv などのシムは launchd から動かないので実体を、Homebrew は brew upgrade で消えないリンクを使う
NODE="$(node bin/node-path.mjs "$(command -v node)")"
SERVER_PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
for bin in gh tmux; do
  dir="$(dirname "$(command -v "$bin" 2>/dev/null || echo /nonexistent/x)")"
  [[ -d "$dir" && ":$SERVER_PATH:" != *":$dir:"* ]] && SERVER_PATH="$dir:$SERVER_PATH"
done

# 6. 登録済みなら外す
if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
  say "stop the running server"
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  for _ in $(seq 1 20); do launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || break; sleep 0.25; done
fi

# 7. ほかのプロセスが 7878 を使っていたら止める (launchd 側が再起動を繰り返すため)
if PIDS="$(lsof -nP -iTCP:$PORT -sTCP:LISTEN -t 2>/dev/null)" && [[ -n "$PIDS" ]]; then
  die "ポート $PORT を別のプロセスが使っています (PID: $(echo $PIDS)). 止めてから ./install.sh をもう一度実行してください"
fi

# 8. plist を書いて登録する
say "register the server with launchd: $PLIST"
mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
node bin/render-plist.mjs --node "$NODE" --repo "$REPO" --log "$LOG" --path "$SERVER_PATH" > "$PLIST.tmp"
plutil -lint -s "$PLIST.tmp" || die "plist の生成に失敗しました"
mv "$PLIST.tmp" "$PLIST"
launchctl bootstrap "$DOMAIN" "$PLIST"

# 9. 起動を待つ
say "wait for http://127.0.0.1:$PORT/"
ok=""
for _ in $(seq 1 60); do
  # http_proxy などが設定されていても 127.0.0.1 へは直接つなぐ
  if curl --noproxy '*' --max-time 2 -fsS -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null && [[ -s "$TOKEN" ]]; then ok=1; break; fi
  sleep 0.25
done
if [[ -z "$ok" ]]; then
  # 起動に失敗したジョブを残すと、ログインのたびに再起動を繰り返す
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  tail -n 20 "$LOG" >&2 || true
  case "$REPO/" in
    "$HOME/Documents/"*|"$HOME/Desktop/"*|"$HOME/Downloads/"*|"$HOME/Library/Mobile Documents/"*)
      warn "書類・デスクトップ・ダウンロード・iCloud Drive の下は、macOS の保護で launchd から読めないことがあります。~/src などに clone し直してください" ;;
  esac
  die "サーバーが起動しませんでした。ログ: $LOG"
fi

# 10. VS Code・Cursor に拡張を入れる (VS Code の端末で動くセッションを開く・送る・終えるため)
editor_clis() {
  local seen="" cli real
  for cli in "$(command -v code 2>/dev/null || true)" \
    "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
    "$(command -v cursor 2>/dev/null || true)" \
    "/Applications/Cursor.app/Contents/Resources/app/bin/cursor"; do
    [[ -n "$cli" && -x "$cli" ]] || continue
    real="$(realpath "$cli" 2>/dev/null || echo "$cli")"
    [[ "$seen" == *"|$real|"* ]] && continue
    seen="$seen|$real|"
    printf '%s\n' "$cli"
  done
}
VSIX="$(mktemp -d)/chan-to-yare-companion.vsix"
installed_ext=""
if ./vscode/build-vsix.sh "$VSIX"; then
  while IFS= read -r cli; do
    [[ -n "$cli" ]] || continue
    say "install the editor extension with $cli"
    if "$cli" --install-extension "$VSIX" --force >/dev/null; then installed_ext=1; else warn "$cli に拡張を入れられませんでした"; fi
  done < <(editor_clis)
else
  warn "VS Code の拡張を組み立てられませんでした"
fi
rm -rf "$(dirname "$VSIX")"

# 11. アプリをビルドして開く (初回起動でログイン項目に自分を登録する)
./macos/build.sh --open

say "installed. サーバーとアプリはログイン時に自動で立ち上がります"
say "更新: git pull && ./install.sh    削除: ./uninstall.sh"
if [[ -n "$installed_ext" ]]; then
  say "VS Code の端末から使うには、開いている VS Code のウィンドウで Developer: Reload Window を実行してください"
fi
