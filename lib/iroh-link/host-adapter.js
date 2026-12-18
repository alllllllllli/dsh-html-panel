// Panel 专属适配器，不从 mesh 同步。宿主仍使用自己的状态目录与二进制。
import { fileURLToPath } from 'node:url';
import { resolveStateRoot as panelStateRoot } from '../butler-state.js';

export { readJsonFile, writeJsonAtomic } from '../butler-state.js';
export { sanitizeOrigin } from '../cluster.js';

export function resolveStateRoot(options = {}) {
  const { root } = options;
  return typeof root === 'string' && root.trim() !== '' ? root : panelStateRoot(options);
}

export function defaultBinaryPath() {
  const exe = process.platform === 'win32' ? 'dumbpipe.exe' : 'dumbpipe';
  return fileURLToPath(new URL(`./vendor/iroh/${exe}`, import.meta.url));
}
