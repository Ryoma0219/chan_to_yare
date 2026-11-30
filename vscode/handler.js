// Chan to Yare のサーバーから届いた頼みを、このウィンドウの端末で実行する。
//
// VS Code の API は引数で受け取る (テストで差し替えるため)。ソケットは server.js が持つ。
// 端末を閉じる操作は持たない。確認待ちの読み直しなどの安全確認はサーバー側 (lib/collect.mjs) にある。
'use strict';

const nodeFs = require('node:fs');
const path = require('node:path');

const MAX_TEXT = 10000;
const MAX_NAME = 200;
// 改行・ESC などが混ざると、貼っただけで送信されたり bracketed paste を抜けたりする
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

const fail = (error) => ({ ok: false, error });
const isPid = (v) => Number.isInteger(v) && v > 0;
const isText = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

// サーバーが `code -r <パス>` でこのウィンドウを前に出すためのパス。
// code -r は、そのパスを開いているウィンドウがないと、最後に使ったウィンドウの中身を置き換える。
// 確実にこのウィンドウに当たるもの (保存したワークスペースファイルか、手元のフォルダ 1 つだけ) 以外は null
function workspacePath(vscode) {
  if (vscode.env.remoteName) return null;
  const file = vscode.workspace.workspaceFile;
  if (file) return file.scheme === 'file' ? file.fsPath : null;
  const folders = vscode.workspace.workspaceFolders ?? [];
  return folders.length === 1 && folders[0].uri.scheme === 'file' ? folders[0].uri.fsPath : null;
}

// シェルがまだ起動していない端末の processId は、起動するまで決まらない
// (信頼されていないワークスペースで、信頼するかを聞かれている間など)。待ちすぎると応答が止まる
function pidOf(terminal, timeoutMs) {
  let timer;
  return Promise.race([
    Promise.resolve(terminal.processId).then((pid) => (isPid(pid) ? pid : null)),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

// token は呼ぶたびにトークンファイルを読み直す関数 (拡張より後にトークンができることがある)
function createHandler({ vscode, token, fs = nodeFs, pidTimeoutMs = 300 }) {
  // 端末ごとの pid。全端末を並べて待つので、待つのは最長でも pidTimeoutMs だけ
  async function terminalsWithPid() {
    const terminals = [...vscode.window.terminals];
    const pids = await Promise.all(terminals.map((t) => pidOf(t, pidTimeoutMs)));
    return terminals.map((t, i) => ({ terminal: t, pid: pids[i] })).filter((x) => x.pid != null);
  }

  async function findTerminal(pid) {
    return (await terminalsWithPid()).find((x) => x.pid === pid)?.terminal ?? null;
  }

  async function withTerminal(req, fn) {
    if (!isPid(req.pid)) return fail('bad-request');
    const t = await findTerminal(req.pid);
    if (!t) return fail('no-terminal');
    fn(t);
    return { ok: true };
  }

  const ops = {
    async list() {
      // リモート (SSH、Dev Containers) の端末の pid はリモートのもの。手元の ps で引くと別の端末に当たりうるので出さない
      const terminals = vscode.env.remoteName
        ? []
        : (await terminalsWithPid()).map(({ terminal, pid }) => ({ pid, name: terminal.name }));
      return {
        ok: true,
        appName: vscode.env.appName,
        appRoot: vscode.env.appRoot,
        workspace: workspacePath(vscode),
        focused: Boolean(vscode.window.state.focused),
        terminals,
      };
    },

    focus: (req) => withTerminal(req, (t) => t.show(false)),

    paste(req) {
      if (!isText(req.text, MAX_TEXT) || CONTROL_RE.test(req.text)) return fail('bad-request');
      return withTerminal(req, (t) => t.sendText(PASTE_START + req.text + PASTE_END, false));
    },

    enter: (req) => withTerminal(req, (t) => t.sendText('\r', false)),

    async launch(req) {
      const { name, cwd, command } = req;
      if (!isText(name, MAX_NAME) || CONTROL_RE.test(name)) return fail('bad-request');
      if (!isText(command, MAX_TEXT) || CONTROL_RE.test(command)) return fail('bad-request');
      if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return fail('bad-request');
      try {
        if (!fs.statSync(cwd).isDirectory()) return fail('bad-request');
      } catch {
        return fail('bad-request');
      }
      const t = vscode.window.createTerminal({ name, cwd });
      t.show(false);
      t.sendText(command, true);
      return { ok: true, pid: await pidOf(t, pidTimeoutMs) };
    },
  };

  return {
    async handle(req) {
      if (!req || typeof req !== 'object') return fail('bad-request');
      const expected = token();
      if (!expected || req.token !== expected) return fail('unauthorized');
      const op = Object.hasOwn(ops, req.op) ? ops[req.op] : null;
      if (!op) return fail('bad-request');
      return op(req);
    },
  };
}

module.exports = { createHandler };
