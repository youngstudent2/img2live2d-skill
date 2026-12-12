// Keep filenames passed to the C runtime relative and ASCII even when the
// parent directory contains spaces or characters outside the system code page.
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
export function evalCore(command, ...files) {
  const args = [command, ...files.map(file=>path.relative(root,file))];
  const exe = path.join(root, 'vts_pipeline/work/purism_harness.exe');
  return execFileSync(exe, args, {cwd:root, encoding:'utf8', maxBuffer:64<<20});
}
