#!/usr/bin/env node
// launchd に書く node のパスを出す。install.sh から呼ばれる。
//
//   node bin/node-path.mjs "$(command -v node)"

import { pickNodePath } from '../lib/launchd.mjs';

process.stdout.write(`${pickNodePath(process.argv[2] || '', process.execPath)}\n`);
