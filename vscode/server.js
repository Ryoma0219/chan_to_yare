// このウィンドウ専用の Unix ソケットで、Chan to Yare のサーバーからの頼みを待つ。
//
// 1 回の接続で JSON を 1 行受け取り、JSON を 1 行返して閉じる。
// ディレクトリは 0700、ソケットは 0600 にして、ほかのユーザーからはつなげないようにする。
'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const MAX_LINE = 64 * 1024;
const BAD = JSON.stringify({ ok: false, error: 'bad-request' });

function listen(sockPath, handle) {
  const dir = path.dirname(sockPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  // 前に落ちたウィンドウの残りなど。同じ pid のソケットは自分のものとみなして置き換える
  fs.rmSync(sockPath, { force: true });

  const server = net.createServer((conn) => {
    let buf = '';
    let done = false;
    const reply = (obj) => {
      if (done) return;
      done = true;
      conn.end(`${typeof obj === 'string' ? obj : JSON.stringify(obj)}\n`);
    };
    conn.setEncoding('utf8');
    conn.setTimeout(5000, () => conn.destroy());
    conn.on('error', () => {});
    conn.on('data', async (chunk) => {
      if (done) return;
      buf += chunk;
      const nl = buf.indexOf('\n');
      if (nl < 0) {
        if (buf.length > MAX_LINE) reply(BAD);
        return;
      }
      let req;
      try {
        req = JSON.parse(buf.slice(0, nl));
      } catch {
        reply(BAD);
        return;
      }
      try {
        reply(await handle(req));
      } catch {
        reply({ ok: false, error: 'failed' });
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(sockPath, () => {
      server.off('error', reject);
      fs.chmodSync(sockPath, 0o600);
      resolve(server);
    });
  });
}

module.exports = { listen };
