# clone したあと 1 コマンドで常駐させるインストーラー

## 目的

- Chan to Yare をチームに配る。受け取った人が clone して 1 コマンド実行すれば、以後はログインするだけでサーバーとアプリが立ち上がる状態にしたい。
- 今は launchd の plist に作者の環境の絶対パス（nodenv の node、`/Users/hosswiii/...`）が書き込まれていて、手で直さないと動かない。

## ゴール / 非ゴール / アンチゴール

- ゴール
  - `./install.sh` を 1 回実行すると、サーバーが launchd に常駐し、アプリがビルドされて開き、次回ログインからはどちらも自動で立ち上がる。
  - `git pull` のあとに同じコマンドをもう一度実行すれば、サーバーの再起動とアプリの作り直しまで済む（何度実行しても壊れない）。
  - `./uninstall.sh` で launchd の登録とアプリを取り除ける。
- 非ゴール
  - Intel Mac への対応（Apple Silicon のみ）。
  - node・Xcode Command Line Tools・gh の自動インストール。足りなければ入れ方を表示して止める。
  - ビルド済みアプリの配布（公証に Developer ID が要るため）。
- アンチゴール
  - 作者の今の環境を壊すこと。旧ラベルのジョブは作者がマージ後に一度だけ手で外す。
  - サーバーの環境変数に `CMUX_*`、`TMUX`、`TMUX_PANE` が入ること（cmux や tmux の中から実行しても）。

## 検討した作り方

- A. `install.sh` が plist をテンプレートから作り、launchd に登録し、`build.sh` でアプリを作る。（採用）
  - 今の構成（launchd がサーバーを常駐させ、アプリは表示するだけ）をそのまま使える。clone したフォルダを動かしたら再実行が要る。
- B. アプリがサーバーを子プロセスとして起動する。
  - アプリを閉じるとサーバーも止まり、再起動の仕組みを Swift で作り直すことになる。
- C. ビルド済み .app を GitHub Releases で配る。
  - 公証していないアプリは Gatekeeper に止められる。

ユーザーは A を選んだ。

## 作り方

- 今の launchd の plist をテンプレート（`launchd/dev.chan-to-yare.server.plist.template`）に置き換え、`__NODE__`、`__REPO__`、`__LOG__`、`__PATH__` を埋める。ラベルは `dev.chan-to-yare.server`（配布物に作者名を入れないため、旧 `com.<作者>.cc-dashboard` から変える）。アプリのバンドル ID は変えない（通知の許可などがリセットされるため）。
- `install.sh`（リポジトリ直下）
  1. `uname -m` が `arm64` でなければ止める。
  2. node 20 以上、`swiftc`（無ければ `xcode-select --install` を案内）を確認する。gh が無いか未ログインなら警告だけ出して続ける（PRs ビュー以外は動く）。
  3. node の実体パスは `node -p process.execPath` で取る（nodenv などのシムを避ける）。
  4. `PATH` は `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin` に、gh と tmux が見つかったディレクトリを足したもの。
  5. plist を `~/Library/LaunchAgents/` に書き、登録済みなら `bootout` してから `bootstrap` する。
  6. `http://127.0.0.1:7878/` が応答し、`~/.config/cc-dashboard/token` ができるまで待つ（タイムアウトしたらログの場所を示して止める）。
  7. `macos/build.sh --open` でアプリを作って開く。アプリは初回起動でログイン項目に自分を登録する（既存の動き）。
- `uninstall.sh`：`bootout` して plist を消し、アプリを終了して `~/Applications/Chan to Yare.app` を消す。トークンと設定（`~/.config/cc-dashboard/`）は残す。
- README の Install を「clone → `./install.sh`」に、HACKING の launchd 節を「install.sh が何をするか」に書き換える。
- 環境変数は `env -i` 相当で起動されるので、plist に書いたもの以外は入らない（launchd の仕様）。

## 作り手に任せること

- スクリプト内のメッセージの文言、色付けの有無。
- `install.sh` のテスト方法（plist の生成部分を関数に分けて、一時ディレクトリで確かめる程度でよい）。
