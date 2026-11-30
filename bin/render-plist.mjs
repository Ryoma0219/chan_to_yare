#!/usr/bin/env node
// launchd の plist をテンプレートから作って標準出力に出す。install.sh から呼ばれる。
//
//   node bin/render-plist.mjs --node <path> --repo <path> --log <path> --path <PATH>

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { LABEL, renderPlist } from '../lib/launchd.mjs';

const names = ['node', 'repo', 'log', 'path'];
let values;
try {
  ({ values } = parseArgs({ options: Object.fromEntries(names.map((n) => [n, { type: 'string' }])) }));
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
const missing = names.filter((n) => !values[n]);
if (missing.length) {
  console.error(`usage: render-plist.mjs ${names.map((n) => `--${n} <value>`).join(' ')} (missing: ${missing.join(', ')})`);
  process.exit(1);
}

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const template = fs.readFileSync(path.join(root, 'launchd', `${LABEL}.plist.template`), 'utf8');
process.stdout.write(renderPlist(template, values));
