import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createHandler } = require('../vscode/handler.js');
import { fakeVscode } from './helpers/fake-vscode.mjs';

const TOKEN = 'a'.repeat(64);

const handlerFor = (fake) => createHandler({ vscode: fake.vscode, token: () => TOKEN });

test('list returns terminals with their shell pids', async () => {
  const res = await handlerFor(fakeVscode()).handle({ token: TOKEN, op: 'list' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.terminals, [{ pid: 11, name: 'zsh' }, { pid: 12, name: 'claude' }]);
  assert.equal(res.workspace, '/w');
  assert.equal(res.focused, true);
  assert.equal(res.appName, 'Visual Studio Code');
});

test('list prefers a saved workspace file and ignores an untitled one', async () => {
  const fake = fakeVscode();
  fake.vscode.workspace.workspaceFile = { fsPath: '/w/x.code-workspace', scheme: 'file' };
  assert.equal((await handlerFor(fake).handle({ token: TOKEN, op: 'list' })).workspace, '/w/x.code-workspace');
});

// code -r <パス> は、そのパスを開いているウィンドウがなければ、最後に使ったウィンドウの中身を置き換える。
// 確実にそのウィンドウへ移れるパスでなければ返さない (サーバーは open -a に切り替える)
test('list gives no workspace when code -r could not find this window', async () => {
  const folder = (fsPath, scheme = 'file') => ({ uri: { fsPath, scheme } });
  const cases = [
    ['untitled multi-root', { fsPath: '/Untitled-1', scheme: 'untitled' }, [folder('/a'), folder('/b')]],
    ['untitled with one folder', { fsPath: '/Untitled-1', scheme: 'untitled' }, [folder('/a')]],
    ['two folders', undefined, [folder('/a'), folder('/b')]],
    ['remote folder', undefined, [folder('/home/me/w', 'vscode-remote')]],
    ['no folder', undefined, undefined],
  ];
  for (const [label, workspaceFile, workspaceFolders] of cases) {
    const fake = fakeVscode();
    fake.vscode.workspace.workspaceFile = workspaceFile;
    fake.vscode.workspace.workspaceFolders = workspaceFolders;
    assert.equal((await handlerFor(fake).handle({ token: TOKEN, op: 'list' })).workspace, null, label);
  }
});

test('a remote window lists no terminals', async () => {
  // リモート (SSH、Dev Containers) の端末の pid はリモートのもの。手元の ps で引くと別の端末に当たりうる
  const fake = fakeVscode();
  fake.vscode.env.remoteName = 'ssh-remote';
  const res = await handlerFor(fake).handle({ token: TOKEN, op: 'list' });
  assert.deepEqual(res.terminals, []);
  assert.equal(res.workspace, null);
});

test('rejects a wrong or missing token and types nothing', async () => {
  const fake = fakeVscode();
  const h = handlerFor(fake);
  assert.deepEqual(await h.handle({ op: 'paste', pid: 11, text: 'x' }), { ok: false, error: 'unauthorized' });
  assert.deepEqual(await h.handle({ token: 'bad', op: 'paste', pid: 11, text: 'x' }), { ok: false, error: 'unauthorized' });
  assert.deepEqual(fake.sent.get(11), []);
});

test('rejects everything when there is no token file', async () => {
  const fake = fakeVscode();
  const h = createHandler({ vscode: fake.vscode, token: () => null });
  assert.deepEqual(await h.handle({ token: null, op: 'list' }), { ok: false, error: 'unauthorized' });
});

test('paste wraps the text in bracketed paste and does not submit', async () => {
  const fake = fakeVscode();
  assert.deepEqual(await handlerFor(fake).handle({ token: TOKEN, op: 'paste', pid: 11, text: 'hello' }), { ok: true });
  assert.deepEqual(fake.sent.get(11), [['\x1b[200~hello\x1b[201~', false]]);
  assert.deepEqual(fake.sent.get(12), []);
});

test('paste refuses control characters', async () => {
  const fake = fakeVscode();
  const h = handlerFor(fake);
  for (const text of ['a\nb', 'a\x1b[201~b', 'a\rb', '', 'x'.repeat(10001)]) {
    assert.deepEqual(await h.handle({ token: TOKEN, op: 'paste', pid: 11, text }), { ok: false, error: 'bad-request' }, JSON.stringify(text));
  }
  assert.deepEqual(fake.sent.get(11), []);
});

test('enter sends a carriage return', async () => {
  const fake = fakeVscode();
  assert.deepEqual(await handlerFor(fake).handle({ token: TOKEN, op: 'enter', pid: 12 }), { ok: true });
  assert.deepEqual(fake.sent.get(12), [['\r', false]]);
});

test('focus shows the terminal and takes focus', async () => {
  const fake = fakeVscode();
  assert.deepEqual(await handlerFor(fake).handle({ token: TOKEN, op: 'focus', pid: 12 }), { ok: true });
  assert.deepEqual(fake.shown, [[12, false]]);
});

test('unknown pid is no-terminal', async () => {
  const res = await handlerFor(fakeVscode()).handle({ token: TOKEN, op: 'enter', pid: 77 });
  assert.deepEqual(res, { ok: false, error: 'no-terminal' });
});

test('a bad pid or op is bad-request', async () => {
  const h = handlerFor(fakeVscode());
  assert.deepEqual(await h.handle({ token: TOKEN, op: 'enter', pid: '11' }), { ok: false, error: 'bad-request' });
  assert.deepEqual(await h.handle({ token: TOKEN, op: 'enter', pid: -1 }), { ok: false, error: 'bad-request' });
  assert.deepEqual(await h.handle({ token: TOKEN, op: 'close', pid: 11 }), { ok: false, error: 'bad-request' });
  assert.deepEqual(await h.handle(null), { ok: false, error: 'bad-request' });
});

test('launch opens a terminal in the folder and runs the command', async () => {
  const fake = fakeVscode();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccd-launch-'));
  const res = await handlerFor(fake).handle({ token: TOKEN, op: 'launch', name: 'n', cwd: dir, command: ' claude --resume X' });
  assert.deepEqual(res, { ok: true, pid: 99 });
  assert.deepEqual(fake.created, [{ name: 'n', cwd: dir }]);
  assert.deepEqual(fake.sent.get(99), [[' claude --resume X', true]]);
  assert.deepEqual(fake.shown, [[99, false]]);
});

test('launch refuses a relative or missing folder, or a command with a newline', async () => {
  const fake = fakeVscode();
  const h = handlerFor(fake);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccd-launch-'));
  for (const req of [
    { name: 'n', cwd: 'w', command: 'claude' },
    { name: 'n', cwd: '/nonexistent/ccd', command: 'claude' },
    { name: 'n', cwd: dir, command: 'claude\nrm -rf x' },
    { name: 'n', cwd: dir, command: '' },
    { name: 'x'.repeat(201), cwd: dir, command: 'claude' },
  ]) {
    assert.deepEqual(await h.handle({ token: TOKEN, op: 'launch', ...req }), { ok: false, error: 'bad-request' }, JSON.stringify(req));
  }
  assert.deepEqual(fake.created, []);
});

// ---- ソケット (vscode/server.js) ----
import net from 'node:net';
const { listen } = require('../vscode/server.js');

function ask(sock, line) {
  return new Promise((resolve, reject) => {
    const c = net.connect(sock);
    let buf = '';
    c.on('data', (d) => (buf += d));
    c.on('end', () => resolve(buf));
    c.on('error', reject);
    c.write(line);
  });
}

const tmpSock = () => {
  // macOS のソケットのパスは 104 バイトまで。os.tmpdir() は長いので /tmp を使う
  const base = fs.mkdtempSync('/tmp/ccd-');
  return { base, dir: path.join(base, 'vscode'), sock: path.join(base, 'vscode', '1.sock') };
};

test('listen answers one JSON line per connection', async (t) => {
  const { base, sock } = tmpSock();
  const got = [];
  const server = await listen(sock, async (req) => (got.push(req), { ok: true, echo: req.op }));
  t.after(() => (server.close(), fs.rmSync(base, { recursive: true, force: true })));
  assert.equal(await ask(sock, '{"op":"ping"}\n'), '{"ok":true,"echo":"ping"}\n');
  assert.deepEqual(got, [{ op: 'ping' }]);
});

test('socket and folder are private', async (t) => {
  const { base, dir, sock } = tmpSock();
  const server = await listen(sock, async () => ({ ok: true }));
  t.after(() => (server.close(), fs.rmSync(base, { recursive: true, force: true })));
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(sock).mode & 0o777, 0o600);
});

test('a broken line gets bad-request', async (t) => {
  const { base, sock } = tmpSock();
  const server = await listen(sock, async () => ({ ok: true }));
  t.after(() => (server.close(), fs.rmSync(base, { recursive: true, force: true })));
  assert.equal(await ask(sock, 'not json\n'), '{"ok":false,"error":"bad-request"}\n');
});

test('a stale socket file is replaced', async (t) => {
  const { base, dir, sock } = tmpSock();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(sock, 'stale');
  const server = await listen(sock, async () => ({ ok: true }));
  t.after(() => (server.close(), fs.rmSync(base, { recursive: true, force: true })));
  assert.equal(await ask(sock, '{}\n'), '{"ok":true}\n');
});

test('list skips a terminal whose shell has not started yet', async () => {
  const fake = fakeVscode({ terminals: [[null, 'starting'], [12, 'claude']] });
  const started = Date.now();
  const res = await createHandler({ vscode: fake.vscode, token: () => TOKEN, pidTimeoutMs: 50 }).handle({ token: TOKEN, op: 'list' });
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(res.terminals, [{ pid: 12, name: 'claude' }]);
});

test('enter still finds a terminal behind one that has not started', async () => {
  const fake = fakeVscode({ terminals: [[null, 'starting'], [12, 'claude']] });
  const res = await createHandler({ vscode: fake.vscode, token: () => TOKEN, pidTimeoutMs: 50 }).handle({ token: TOKEN, op: 'enter', pid: 12 });
  assert.deepEqual(res, { ok: true });
});

test('launch answers even before the new shell has a pid', async () => {
  const fake = fakeVscode({ nextPid: null });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccd-launch-'));
  const res = await createHandler({ vscode: fake.vscode, token: () => TOKEN, pidTimeoutMs: 50 }).handle({ token: TOKEN, op: 'launch', name: 'n', cwd: dir, command: 'claude' });
  assert.deepEqual(res, { ok: true, pid: null });
  assert.deepEqual(fake.sent.get('pending'), [['claude', true]]);
});
