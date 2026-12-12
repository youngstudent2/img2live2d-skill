// Local, read-only Studio. Capture output belongs to the test runner.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = await realpath(fileURLToPath(new URL('.', import.meta.url)));
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.wasm': 'application/wasm', '.task': 'application/octet-stream',
  '.tflite': 'application/octet-stream', '.map': 'application/json',
  '.png': 'image/png', '.md': 'text/plain; charset=utf-8',
  '.psd': 'application/octet-stream', '.zip': 'application/zip',
};
const files = new Set([
  'index.html', 'styles.css', 'LICENSE-ARTWORK.md', 'assets/master_4k.png',
  'assets/kouhai_commercial_200layers_4k.psd', 'assets/rig_v3.json',
  'vts/kouhai_v3_VTS_share.zip', 'scripts/expression_regression_browser.js',
  'scripts/seam_detail_browser.js',
]);
const server = createServer(async (req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  const url = req.url.split('?')[0];
  if (url === '/favicon.ico') return res.writeHead(204).end();
  const name = url === '/' ? 'index.html' : url.slice(1);
  if (!files.has(name) && !/^src\/(ui|engine)\/[a-z0-9_-]+\.m?js$/.test(name)
      && !/^assets\/(?:vision|audio)\/(?:wasm\/)?[a-z0-9_-]+\.(?:js|mjs|wasm|task|tflite|js\.map)$/.test(name)
      && !/^assets\/atlas_\d+\.png$/.test(name)) return res.writeHead(404).end();
  try {
    const file = resolve(root, name);
    if (!(await realpath(file)).startsWith(root + sep)) return res.writeHead(403).end();
    const info = await stat(file);
    if (!info.isFile()) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': types[extname(name)], 'Content-Length': info.size,
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') return res.end();
    const stream = createReadStream(file);
    res.once('close', () => stream.destroy());
    stream.on('error', () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(Number(process.env.PORT ?? 4174), '127.0.0.1', () => {
  console.log('Little Devil Kouhai Studio http://127.0.0.1:' + server.address().port);
});
