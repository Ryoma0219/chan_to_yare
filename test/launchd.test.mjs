import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LABEL, renderPlist, pickNodePath } from '../lib/launchd.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const template = fs.readFileSync(path.join(root, 'launchd', `${LABEL}.plist.template`), 'utf8');
const values = { node: '/n/node', repo: '/r', log: '/l.log', path: '/bin' };
const writeTmp = (text) => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ccd-plist-')), 'x.plist');
  fs.writeFileSync(f, text);
  return f;
};
const odd = { ...values, repo: '/Users/a b/x&y<z' };

test('fills every placeholder', () => {
  const out = renderPlist(template, values);
  assert.ok(!out.includes('__'));
  assert.ok(out.includes('<string>/r/server.mjs</string>'));
  assert.ok(out.includes('<key>WorkingDirectory</key><string>/r</string>'));
});

test('escapes XML in paths', () => {
  const out = renderPlist(template, odd);
  assert.ok(out.includes('x&amp;y&lt;z'));
  assert.ok(!out.includes('x&y'));
});

test('throws on a leftover placeholder', () => {
  assert.throws(() => renderPlist('<string>__FOO__</string>', values));
});

test('plutil accepts the output', () => {
  const f = writeTmp(renderPlist(template, odd));
  assert.equal(spawnSync('plutil', ['-lint', f]).status, 0);
});

test('only PATH in EnvironmentVariables', () => {
  const f = writeTmp(renderPlist(template, odd));
  const p = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', f], { encoding: 'utf8' }));
  assert.deepEqual(Object.keys(p.EnvironmentVariables), ['PATH']);
  assert.equal(p.Label, LABEL);
  assert.equal(p.KeepAlive, true);
  assert.equal(p.RunAtLoad, true);
  assert.deepEqual(p.ProgramArguments, ['/n/node', '/Users/a b/x&y<z/server.mjs']);
});

test('CLI fails without arguments', () => {
  assert.equal(spawnSync(process.execPath, [path.join(root, 'bin', 'render-plist.mjs')]).status, 1);
});

test('CLI prints the filled template', () => {
  const out = execFileSync(process.execPath, [path.join(root, 'bin', 'render-plist.mjs'),
    '--node', '/n/node', '--repo', '/r', '--log', '/l.log', '--path', '/bin'], { encoding: 'utf8' });
  assert.equal(out, renderPlist(template, values));
});

const tmpDir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ccd-node-')));

test('pickNodePath keeps a symlink that points at the running node (Homebrew)', () => {
  const d = tmpDir();
  const real = path.join(d, 'Cellar', 'node', '25.8.2', 'bin', 'node');
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, '');
  const link = path.join(d, 'bin', 'node');
  fs.mkdirSync(path.dirname(link));
  fs.symlinkSync(real, link);
  assert.equal(pickNodePath(link, real), link);
});

test('pickNodePath uses the real binary behind a shim script (nodenv)', () => {
  const d = tmpDir();
  const shim = path.join(d, 'shims', 'node');
  fs.mkdirSync(path.dirname(shim));
  fs.writeFileSync(shim, '#!/bin/bash\nexec nodenv exec node "$@"\n');
  const real = path.join(d, 'versions', '22', 'bin', 'node');
  assert.equal(pickNodePath(shim, real), real);
});

test('pickNodePath falls back to the real binary when the command is missing', () => {
  assert.equal(pickNodePath('', '/x/node'), '/x/node');
  assert.equal(pickNodePath('/nope/node', '/x/node'), '/x/node');
});

test('node-path CLI prints the running node when given no command', () => {
  const out = execFileSync(process.execPath, [path.join(root, 'bin', 'node-path.mjs'), ''], { encoding: 'utf8' });
  assert.equal(out.trim(), process.execPath);
});
