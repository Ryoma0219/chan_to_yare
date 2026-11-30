import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// lib/collect.mjs は読み込んだ時点の HOME から ~/.claude を決めるので、先に一時ディレクトリへ向ける
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ccd-home-'));
process.env.HOME = HOME;
const SESSIONS = path.join(HOME, '.claude', 'sessions');

let Collector;
let createVscode;
before(async () => {
  ({ Collector } = await import('../lib/collect.mjs'));
  ({ createVscode } = await import('../lib/terminals/vscode.mjs'));
});

// このテストのプロセス自身を、動いているセッションに見立てる
function writeSession(sessionId) {
  fs.mkdirSync(SESSIONS, { recursive: true });
  fs.writeFileSync(
    path.join(SESSIONS, `${process.pid}.json`),
    JSON.stringify({ pid: process.pid, sessionId, cwd: HOME, startedAt: Date.now(), kind: 'interactive', status: 'idle' }),
  );
}

const collectorWith = (termProgram) => {
  const run = async (cmd, args) => (cmd === 'ps' && args[0] === 'eww' ? ` ${process.pid} ttys005  claude TERM_PROGRAM=${termProgram}\n` : '');
  // 拡張が入っていない VS Code: ソケットのディレクトリがない
  const vscode = createVscode({ dir: path.join(HOME, 'no-such-dir') });
  return new Collector({ run, backends: [vscode] });
};

test('a VS Code session without the companion gets a hint', async () => {
  writeSession('s-vscode');
  const c = collectorWith('vscode');
  const { sessions } = await c.snapshot();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].tab, null);
  assert.equal(sessions[0].tabHint, 'vscode-no-companion');
  assert.deepEqual(await c.sendMemo('s-vscode', 'hi'), { ok: false, reason: 'vscode-no-companion' });
  assert.deepEqual(await c.focus('s-vscode'), { ok: false, reason: 'vscode-no-companion' });
});

test('other sessions without a tab keep tab-not-found', async () => {
  writeSession('s-iterm');
  const c = collectorWith('iTerm.app');
  const { sessions } = await c.snapshot();
  assert.equal(sessions[0].tabHint, null);
  assert.deepEqual(await c.sendMemo('s-iterm', 'hi'), { ok: false, reason: 'tab-not-found' });
});
