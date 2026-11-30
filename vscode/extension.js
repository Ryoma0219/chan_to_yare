// Chan to Yare companion。
//
// Chan to Yare のダッシュボードから、VS Code の端末で動く Claude Code のセッションを
// 開く (フォーカス)・依頼を送る・終える・新しく開くための窓口。
// ウィンドウごとに ~/.config/cc-dashboard/vscode/<拡張ホストの pid>.sock で待ち受ける。
// 頼みにはダッシュボードのトークン (~/.config/cc-dashboard/token) が要る。
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vscode = require('vscode');
const { createHandler } = require('./handler.js');
const { listen } = require('./server.js');

const CONFIG_DIR = path.join(os.homedir(), '.config', 'cc-dashboard');
const TOKEN_FILE = path.join(CONFIG_DIR, 'token');
const SOCK = path.join(CONFIG_DIR, 'vscode', `${process.pid}.sock`);
const TOKEN_RE = /^[0-9a-f]{64}$/;

let server = null;

function readToken() {
  try {
    const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    return TOKEN_RE.test(t) ? t : null;
  } catch {
    return null;
  }
}

async function activate() {
  const handler = createHandler({ vscode, token: readToken });
  try {
    server = await listen(SOCK, (req) => handler.handle(req));
  } catch (e) {
    console.error('[chan-to-yare] could not listen on', SOCK, e);
  }
}

function deactivate() {
  if (server) server.close();
  server = null;
  fs.rmSync(SOCK, { force: true });
}

module.exports = { activate, deactivate };
