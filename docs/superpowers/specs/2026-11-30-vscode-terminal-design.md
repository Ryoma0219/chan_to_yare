# VS Code の端末で動くセッションを操作できるようにする

## 目的

- VS Code の端末で claude を動かしている人は、Live の Open、Send、Exit が使えない。Slack で同僚から報告があった。
- cmux や tmux と違い、VS Code には外から特定の端末タブを選んだり文字を送ったりする CLI がない。そのため今は、どのタブにいるかも分からず「No terminal tab found」になる。

## ゴール / 非ゴール / アンチゴール

- ゴール
  - VS Code（と Cursor など VS Code 系のエディタ）の端末で動くセッションで、Open、Send、Remember、Exit が cmux や tmux と同じように動く。
  - Resume、Hand off、Improve Claude の新しいセッションを、VS Code の新しい端末で開ける。
  - 拡張が入っていない VS Code のセッションでは、何をすれば使えるようになるかを画面に出す。
  - `./install.sh` を実行するだけで拡張も入る。
- 非ゴール
  - Claude Code の VS Code 拡張（サイドパネル）で動くセッション。端末がないので対象外。
  - VS Code Marketplace への公開。
  - リモート（SSH、Dev Containers）の VS Code の端末。
- アンチゴール
  - 確認待ちのセッションに文字を打ち、許可の選択肢を選んでしまうこと。今の安全確認（`lib/collect.mjs`）を必ず通す。
  - トークンを持たないプロセスが、拡張を通じて VS Code の端末に文字を打てるようになること。
  - 端末を閉じる操作を持つこと。

## 検討した作り方

- A. VS Code の端末の中で tmux を起動して使ってもらう。
  - コードの変更はない。毎回 tmux を挟む手間が利用者に残り、Open で VS Code のどの端末タブかまでは選べない。
- B. 小さな VS Code 拡張を同梱し、サーバーから Unix ソケットで頼む。（採用）
  - 拡張は端末の一覧、フォーカス、文字入力、新しい端末を引き受ける。
  - 部品が 1 つ増え、入れたあとに VS Code のウィンドウの Reload が要る。
- C. 拡張が入っていない VS Code のセッションを見分けて、案内を出す。（B と組み合わせて採用）

ユーザーは、VS Code の端末で claude を起動していると確認したうえで、B と C を選んだ。新しいセッションを VS Code で開く（launch）ことも含めると決めた。

## 作り方

### 拡張（`vscode/`）

- 依存ライブラリなしの CommonJS で書き、`onStartupFinished` で有効にする。ID は `chan-to-yare.companion`。
- 有効になると、`~/.config/cc-dashboard/vscode/<拡張ホストの pid>.sock` で待ち受ける。ディレクトリは 0700、ソケットは 0600 にする。終了時にソケットを消す。
- 1 回の接続で JSON を 1 行受け取り、JSON を 1 行返す。リクエストには `~/.config/cc-dashboard/token` の値を必ず含める。一致しなければ断る。
- 受け付ける操作
  - `list`：このウィンドウの端末（シェルの pid と名前）と、ウィンドウを前に出すための情報（ワークスペースのパス、エディタの `appRoot`）を返す。
  - `focus`：指定した端末を `terminal.show()` する。
  - `paste`：bracketed paste（`ESC[200~` と `ESC[201~`）で囲んで `sendText(text, false)` する。改行で送信されない。
  - `enter`：`\r` を送る。
  - `launch`：`createTerminal({ name, cwd })` で端末を作り、表示し、コマンドを打って実行する。
- 拡張の中身は、VS Code の API を受け取る純粋な関数（リクエストを処理する部分）と、ソケットを開く薄い部分に分け、前者を `node:test` で確かめられるようにする。

### サーバー（`lib/terminals/vscode.mjs`）

- cmux、tmux と同じ形のモジュールを足す。`can` は focus、send、launch のすべて。
- 見分け方は、プロセスの環境変数 `TERM_PROGRAM=vscode`（Cursor も同じ値）と tty。
  - `listTabs` は各ソケットに `list` を頼み、返ってきたシェルの pid の tty を `ps` で引く。タブのキーと `tab.tty` はその tty にする。
  - claude のプロセスはシェルと同じ tty にいるので、今の `sameTty` の確認でそのまま突き合わせられる。間に `npx` などが挟まっても崩れない。
  - `identify(env, tty)` が tty を受け取れるよう、`identifyAll` から tty を渡す。
- 優先順は tmux、vscode、cmux にする。cmux から起動した VS Code の端末には、古い `CMUX_SURFACE_ID` が残っていることがあるため。
- `focus` は、拡張の `focus` のあと、ウィンドウを前に出す。ワークスペースのパスがあれば `<appRoot>/bin/code -r <パス>`（Cursor なら同じ場所の CLI）で、そのウィンドウを前に出す。なければ `open -a` でアプリを前に出す。複数ウィンドウで期待どおりになるかは実機で確かめる。
- `launch` は、動いているセッションが一番多いウィンドウで開く。なければ、最後に応答したウィンドウで開く。
- `available()` は、ソケットのディレクトリに 1 つでもソケットがあるとき true にする。
- 応答しないソケット（VS Code が落ちて残ったもの）は無視する。消さない。

### 案内（案 C）

- 候補に vscode が含まれるのにタブが見つからないセッションには、`tab-not-found` の代わりに `vscode-no-companion` を返す。
- 画面では「./install.sh を実行して、VS Code のウィンドウを Reload してください」と出す。

### インストール

- `install.sh` で、`vscode/` から `.vsix` を zip で組み立てる（`vsce` などの依存は足さない）。
- VS Code と Cursor の CLI が見つかれば、それぞれ `--install-extension` で入れる。見つからなければ飛ばして続ける。
- 入れたあと、開いている VS Code のウィンドウを Reload するよう表示する。
- `uninstall.sh` で `--uninstall-extension` する。
- README の対応表と、HACKING の Terminals 節を書き換える。

## 作り手に任せること

- ソケットの通信のタイムアウト（数百ミリ秒から 1 秒程度）。
- `.vsix` のマニフェストの細部。
- 画面の文言。
- ウィンドウを前に出す方法は、実機で試して一番確実なものにしてよい。
