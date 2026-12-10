import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST_DIR = path.resolve('dist');
const INDEX_HTML = path.join(DIST_DIR, 'index.html');
const MAX_INITIAL_GZIP_KB = 100;

if (!fs.existsSync(INDEX_HTML)) {
  console.error('dist/index.html not found. Run `npm run build` first.');
  process.exit(1);
}

const html = fs.readFileSync(INDEX_HTML, 'utf8');
// Measure only Vite-emitted entry & modulepreload JS chunks referenced by index.html
const matches = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)]
  .map((m) => m[1])
  .filter((p) => p && !p.includes('telegram-web-app.js'));
const uniqueChunks = [...new Set(matches)];

let totalRaw = 0;
let totalGzip = 0;

console.log('=== Initial Home Route Bundle Budget (dist/index.html Vite chunks) ===');
for (const rel of uniqueChunks.sort()) {
  const fullPath = path.join(DIST_DIR, rel.replace(/^\//, ''));
  const buf = fs.readFileSync(fullPath);
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  totalRaw += buf.length;
  totalGzip += gz;
  console.log(
    `  ${rel.padEnd(44)} raw: ${(buf.length / 1024).toFixed(1)} KB | gzip: ${(gz / 1024).toFixed(1)} KB`,
  );
}

const totalGzipKb = totalGzip / 1024;
console.log(
  `\nInitial Home JS raw: ${(totalRaw / 1024).toFixed(1)} KB | gzip: ${totalGzipKb.toFixed(1)} KB (budget <= ${MAX_INITIAL_GZIP_KB} KB)`,
);

if (totalGzipKb > MAX_INITIAL_GZIP_KB) {
  console.error(
    `FAIL: Initial Home JS gzip (${totalGzipKb.toFixed(1)} KB) exceeds ${MAX_INITIAL_GZIP_KB} KB budget!`,
  );
  process.exit(1);
}
console.log('PASS: Within <= 100 KB gzipped Home bundle budget.');
