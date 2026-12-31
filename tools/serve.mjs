import http from 'node:http'; import { readFile } from 'node:fs/promises'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wgsl': 'text/plain', '.css': 'text/css' };
export function serve(port = 5173) {
  return new Promise((ok, fail) => {
    const s = http.createServer(async (q, r) => {
      const p = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
      if (!p.startsWith(root + path.sep)) { r.writeHead(403).end(); return; }
      try { const b = await readFile(p); r.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(b); }
      catch { r.writeHead(404).end('not found'); }
    });
    s.on('error', fail); s.listen(port, '127.0.0.1', () => ok(s));
  });
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { const port = +(process.env.PORT ?? 5173); await serve(port); console.log(`http://localhost:${port}`); }
