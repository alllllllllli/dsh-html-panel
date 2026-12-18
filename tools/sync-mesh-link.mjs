#!/usr/bin/env node
// 单向 vendoring：dsh-team-mesh → panel。默认只检查，绝不修改 mesh、宿主适配器或 vendor 二进制。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const panel = fileURLToPath(new URL('../', import.meta.url));
const [root, mode = '--check', ...extra] = process.argv.slice(2);
if (!root || !['--check', '--write'].includes(mode) || extra.length) {
  throw new Error('用法: node tools/sync-mesh-link.mjs <mesh工作树> [--check|--write]');
}
const mesh = path.resolve(root);
const pkg = JSON.parse(fs.readFileSync(path.join(mesh, 'package.json'), 'utf8'));
if (pkg.name !== 'dsh-team-mesh' || pkg.version !== '0.8.1') {
  throw new Error('需要 dsh-team-mesh 0.8.1；升级前请先核对适配器与文件清单');
}
const modules = [
  'frp-targets.js', 'route-prefs.js', 'iroh-link/front.js', 'iroh-link/index.js',
  'iroh-link/shared.js', 'iroh-link/transports/frp.js', 'iroh-link/transports/iroh.js',
  'iroh-link/transports/ssh.js', 'iroh-link/frpc-host.ps1', 'iroh-link/run-frpc.cmd',
];
const pairs = modules.map(name => ['src/' + name, 'lib/' + name]);
pairs.push(['tools/frp_selfcheck.mjs', 'tools/frp-selfcheck.mjs']);
const normalize = text => text.replaceAll('\r\n', '\n');
const changes = [];
for (const [source, name] of pairs) {
  let text = fs.readFileSync(path.join(mesh, source), 'utf8');
  if (name === 'tools/frp-selfcheck.mjs') {
    text = text.replaceAll('../src/', '../lib/').replaceAll('frp_selfcheck', 'frp-selfcheck');
  }
  const dest = path.join(panel, name);
  const old = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : null;
  if (old !== null && normalize(old) === normalize(text)) continue;
  if (old !== null) text = old.includes('\r\n') ? normalize(text).replaceAll('\n', '\r\n') : normalize(text);
  changes.push({ name, dest, text });
}
for (const { name, dest, text } of changes) {
  console.log(mode, name);
  if (mode === '--write') fs.writeFileSync(dest, text);
}
console.log('mesh ' + pkg.version + ': ' + pairs.length + ' files, ' + changes.length + ' differences');
if (mode === '--check' && changes.length) process.exitCode = 1;
