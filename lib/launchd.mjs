// launchd の plist をテンプレート (launchd/<LABEL>.plist.template) から作る。
// install.sh が bin/render-plist.mjs 経由で使う。値はパスなので XML エスケープしてから埋める。

import fs from 'node:fs';

export const LABEL = 'com.ryoma0219.cc-dashboard';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const escapeXml = (s) => String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

export function renderPlist(template, { node, repo, log, path }) {
  const values = { NODE: node, REPO: repo, LOG: log, PATH: path };
  const out = template.replace(/__([A-Z]+)__/g, (m, key) => (values[key] == null ? m : escapeXml(values[key])));
  const left = out.match(/__[A-Z]+__/);
  if (left) throw new Error(`placeholder not filled: ${left[0]}`);
  return out;
}

// launchd に書く node のパスを選ぶ。command は `command -v node` の結果、execPath は実行中の node の実体。
// Homebrew の /opt/homebrew/bin/node は Cellar/node/<版>/bin/node へのリンクで、版のフォルダは
// brew upgrade で消える。リンクの先が実行中の node なら、消えないリンクの方を使う。
// nodenv などのシムはスクリプトで launchd から動かないので、実体を使う。
export function pickNodePath(command, execPath) {
  if (!command) return execPath;
  try {
    return fs.realpathSync(command) === fs.realpathSync(execPath) ? command : execPath;
  } catch {
    return execPath;
  }
}
