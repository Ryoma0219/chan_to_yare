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

test('tabs of a terminal that went away are dropped, so the hint shows', async () => {
  writeSession('s-gone');
  let up = true;
  const backend = {
    id: 'vscode',
    label: 'VS Code',
    envKeys: ['TERM_PROGRAM'],
    can: { focus: true, send: true, launch: true },
    available: () => up,
    identify: (env, tty) => (env.TERM_PROGRAM === 'vscode' ? tty : null),
    listTabs: async () => new Map([['/dev/ttys005', { id: 1, tty: '/dev/ttys005', title: 't' }]]),
  };
  const run = async (cmd, args) => (cmd === 'ps' && args[0] === 'eww' ? ` ${process.pid} ttys005  claude TERM_PROGRAM=vscode\n` : '');
  const c = new Collector({ run, backends: [backend], tabsTtlMs: 0 });
  assert.equal((await c.snapshot()).sessions[0].tab?.terminal, 'vscode');
  up = false; // 拡張を無効にして Reload した、など
  const { sessions } = await c.snapshot();
  assert.equal(sessions[0].tab, null);
  assert.equal(sessions[0].tabHint, 'vscode-no-companion');
});

test('a VS Code session never falls back to the cmux tab it was started from', async () => {
  writeSession('s-stale');
  const SURFACE = '0A1B2C3D-0000-4000-8000-000000000001';
  const pasted = [];
  const cmuxLike = {
    id: 'cmux',
    label: 'cmux',
    envKeys: ['CMUX_SURFACE_ID'],
    can: { focus: true, send: true, launch: true },
    available: () => true,
    identify: (await import('../lib/terminals/cmux.mjs')).default.identify,
    listTabs: async () => new Map([[SURFACE, { id: SURFACE, title: 'origin' }]]),
    paste: async (run, tab, text) => (pasted.push(text), true),
    pressEnter: async () => true,
  };
  const run = async (cmd, args) =>
    cmd === 'ps' && args[0] === 'eww' ? ` ${process.pid} ttys005  claude TERM_PROGRAM=vscode CMUX_SURFACE_ID=${SURFACE}\n` : '';
  const vscode = createVscode({ dir: path.join(HOME, 'no-such-dir') });
  const c = new Collector({ run, backends: [vscode, cmuxLike], tabsTtlMs: 0 });
  const { sessions } = await c.snapshot();
  assert.equal(sessions[0].tab, null);
  assert.equal(sessions[0].tabHint, 'vscode-no-companion');
  assert.deepEqual(await c.sendMemo('s-stale', 'hi'), { ok: false, reason: 'vscode-no-companion' });
  assert.deepEqual(pasted, []);
});

test('tmux in a VS Code terminal never falls back to the cmux tab it was started from', async () => {
  writeSession('s-tmux');
  const SURFACE = '0A1B2C3D-0000-4000-8000-000000000001';
  const pasted = [];
  const terminals = await import('../lib/terminals/index.mjs');
  const real = Object.fromEntries(terminals.BACKENDS.map((b) => [b.id, b]));
  const cmuxLike = { ...real.cmux, available: () => true, listTabs: async () => new Map([[SURFACE, { id: SURFACE, title: 'origin' }]]), paste: async (r, t, x) => (pasted.push(x), true), pressEnter: async () => true };
  // tmux の一覧が一時的に取れない
  const tmuxLike = { ...real.tmux, available: () => true, listTabs: async () => null };
  const run = async (cmd, args) =>
    cmd === 'ps' && args[0] === 'eww'
      ? ` ${process.pid} ttys005  claude TERM_PROGRAM=tmux TMUX=/private/tmp/tmux-501/default,1,0 TMUX_PANE=%3 CMUX_SURFACE_ID=${SURFACE}\n`
      : '';
  const c = new Collector({ run, backends: [tmuxLike, cmuxLike], tabsTtlMs: 0 });
  const { sessions } = await c.snapshot();
  assert.equal(sessions[0].tab, null);
  assert.deepEqual(await c.sendMemo('s-tmux', 'hi'), { ok: false, reason: 'tab-not-found' });
  assert.deepEqual(pasted, []);
});
