// Small local web server. Screen sharing needs https or localhost, so opening the file directly is not enough.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const PORT = Number(process.env.PORT) || 5173;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.bin': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.gz': 'application/gzip' };

const url = `http://localhost:${PORT}/`;
const open = () => { if (process.argv.includes('--open') && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true }); };

const server = http.createServer(async (req, res) => {
  try {
    const p = path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    const file = path.join(DIR, p.endsWith(path.sep) || p === '/' ? 'index.html' : p);
    if (!file.startsWith(DIR + path.sep)) throw new Error('outside');
    const body = await fs.readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
  } catch { res.writeHead(404).end('Not found'); }
});
server.on('error', async (e) => {
  if (e.code === 'EADDRINUSE') {
    // only a second start of this same site is fine; another program may hold the port as well
    const page = await fetch(url, { signal: AbortSignal.timeout(3000) }).then((r) => r.text()).catch(() => '');
    if (page.includes('<title>Stash Quest Scanner</title>')) { console.log(`Already running at ${url}`); return open(); }
  }
  console.error(`Port ${PORT} cannot be used (${e.code}). Another program may be using it. Set PORT to a different number, for example: set PORT=5180`);
  process.exitCode = 1;
});
server.listen(PORT, 'localhost', () => {
  console.log(`Stash Quest Scanner is running at ${url}\nKeep this window open while you use it.`);
  open();
});
