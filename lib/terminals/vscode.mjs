// VS Code (と Cursor など VS Code 系のエディタ) の端末を操作する。
//
// VS Code には外から端末を選んだり文字を送ったりする CLI がないので、同梱の拡張 (vscode/) に頼む。
// 拡張はウィンドウごとに <dir>/<拡張ホストの pid>.sock で待ち受け、頼みにはトークンが要る。
//
// セッションと端末は tty で突き合わせる。拡張は端末のシェルの pid を返すので、その tty を ps で引く。
// claude はシェルと同じ tty で動くので、間に npx などが挟まっても崩れない。
// プロセスの環境変数 TERM_PROGRAM=vscode (Cursor も同じ値) を、VS Code の端末にいる印にする。
// 端末を閉じる操作は持たない。

import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { TOKEN_FILE } from '../auth.mjs';

export const VSCODE_DIR = path.join(os.homedir(), '.config', 'cc-dashboard', 'vscode');
const TTY_RE = /^\/dev\/ttys?\d+$/;
// ウィンドウを前に出すのに使うエディタの CLI。<appRoot>/bin/ にある
const EDITOR_CLIS = ['code', 'cursor', 'codium', 'windsurf'];

function readToken(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim() || null;
  } catch {
    return null;
  }
}

function sockets(dir) {
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.sock'))
      .sort()
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
}

// JSON を 1 行送り、1 行受け取る。つながらない・返事がないときは null
function request(socket, body, timeoutMs) {
  return new Promise((resolve) => {
    let buf = '';
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      conn.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const conn = net.connect(socket);
    conn.setEncoding('utf8');
    conn.on('error', () => finish(null));
    conn.on('data', (chunk) => {
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      try {
        finish(JSON.parse(buf.slice(0, nl)));
      } catch {
        finish(null);
      }
    });
    conn.on('end', () => finish(null));
    conn.on('connect', () => conn.write(`${JSON.stringify(body)}\n`));
  });
}

export function createVscode({ dir = VSCODE_DIR, tokenFile = TOKEN_FILE, timeoutMs = 1000, exists = fs.existsSync } = {}) {
  const ask = async (socket, body) => {
    const res = await request(socket, { ...body, token: readToken(tokenFile) }, timeoutMs);
    return res && typeof res === 'object' ? res : null;
  };

  // 応答したウィンドウと、tty -> 端末の表
  async function collect(run) {
    const socks = sockets(dir);
    const answers = await Promise.all(socks.map(async (socket) => ({ socket, res: await ask(socket, { op: 'list' }) })));
    const windows = answers.filter((a) => a.res?.ok && Array.isArray(a.res.terminals)).map((a) => ({ socket: a.socket, ...a.res }));
    if (!windows.length) return null;

    const pids = windows.flatMap((w) => w.terminals.map((t) => t.pid)).filter((p) => Number.isInteger(p) && p > 0);
    const ttyByPid = new Map();
    if (pids.length) {
      const out = await run('ps', ['-o', 'pid=,tty=', '-p', pids.join(',')]);
      for (const line of (out ?? '').split('\n')) {
        const m = line.match(/^\s*(\d+)\s+(\S+)/);
        if (m && /^ttys?\d+$/.test(m[2])) ttyByPid.set(Number(m[1]), `/dev/${m[2]}`);
      }
    }

    const tabs = new Map();
    for (const w of windows) {
      for (const t of w.terminals) {
        const tty = ttyByPid.get(t.pid);
        if (!tty) continue;
        tabs.set(tty, {
          id: t.pid,
          socket: w.socket,
          title: typeof t.name === 'string' ? t.name : null,
          group: (typeof w.workspace === 'string' && path.basename(w.workspace)) || w.appName || null,
          groupId: w.socket,
          tty,
          appName: typeof w.appName === 'string' ? w.appName : null,
          appRoot: typeof w.appRoot === 'string' ? w.appRoot : null,
          workspace: typeof w.workspace === 'string' ? w.workspace : null,
        });
      }
    }
    return { windows, tabs };
  }

  // そのウィンドウを前に出す。ワークスペースが開いていればエディタの CLI の -r で、そのウィンドウに移る
  async function raise(run, tab) {
    const cli = tab.appRoot && tab.workspace ? EDITOR_CLIS.map((n) => path.join(tab.appRoot, 'bin', n)).find((p) => exists(p)) : null;
    if (cli) {
      await run(cli, ['-r', tab.workspace]);
      return;
    }
    if (tab.appName) await run('open', ['-a', tab.appName]);
  }

  return {
    id: 'vscode',
    label: 'VS Code',
    envKeys: ['TERM_PROGRAM'],
    can: { focus: true, send: true, launch: true },

    available() {
      return sockets(dir).length > 0;
    },

    identify(env, tty = null) {
      return env.TERM_PROGRAM === 'vscode' && tty && TTY_RE.test(tty) ? tty : null;
    },

    async listTabs(run) {
      return (await collect(run))?.tabs ?? null;
    },

    async focus(run, tab) {
      const res = await ask(tab.socket, { op: 'focus', pid: tab.id });
      if (!res?.ok) return false;
      await raise(run, tab);
      return true;
    },

    async paste(run, tab, text) {
      return (await ask(tab.socket, { op: 'paste', pid: tab.id, text }))?.ok === true;
    },

    async pressEnter(run, tab) {
      return (await ask(tab.socket, { op: 'enter', pid: tab.id }))?.ok === true;
    },

    // 動いているセッションが一番多いウィンドウで開く。同数なら前に出ているウィンドウ
    async launch(run, { name, cwd, command }, keys = []) {
      const found = await collect(run);
      if (!found) return false;
      const count = new Map();
      for (const k of keys) {
        const socket = found.tabs.get(k)?.socket;
        if (socket) count.set(socket, (count.get(socket) ?? 0) + 1);
      }
      const target = [...found.windows].sort(
        (a, b) => (count.get(b.socket) ?? 0) - (count.get(a.socket) ?? 0) || Number(b.focused === true) - Number(a.focused === true),
      )[0];
      const res = await ask(target.socket, { op: 'launch', name, cwd, command });
      if (!res?.ok) return false;
      await raise(run, { appRoot: target.appRoot, appName: target.appName, workspace: target.workspace });
      return true;
    },
  };
}

export default createVscode();
