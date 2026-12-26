import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CANDIDATE_DIRS = [
  path.resolve('.cloudflare/output/v1/workers/default/assets'),
  path.resolve('dist/client'),
  path.resolve('dist'),
];
const DIST_DIR =
  CANDIDATE_DIRS.filter((dir) => fs.existsSync(path.join(dir, 'index.html'))).sort(
    (a, b) =>
      fs.statSync(path.join(b, 'index.html')).mtimeMs -
      fs.statSync(path.join(a, 'index.html')).mtimeMs,
  )[0] ?? path.resolve('dist');
const INDEX_HTML = path.join(DIST_DIR, 'index.html');
const MAX_TOTAL_INITIAL_GZIP_KB = 120;
const MAX_APP_CHUNK_GZIP_KB = 30;

if (!fs.existsSync(INDEX_HTML)) {
  console.error('dist/index.html not found. Run `npm run build` first.');
  process.exit(1);
}

const html = fs.readFileSync(INDEX_HTML, 'utf8');
const matches = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)]
  .map((m) => m[1])
  .filter((p) => p && !p.includes('telegram-web-app.js'));
const uniqueChunks = [...new Set(matches)];

let totalRaw = 0;
let totalGzip = 0;
let appGzip = 0;

console.log('=== Initial Home Route Bundle Budget (dist/index.html Vite chunks) ===');
for (const rel of uniqueChunks.sort()) {
  const fullPath = path.join(DIST_DIR, rel.replace(/^\//, ''));
  const buf = fs.readFileSync(fullPath);
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  totalRaw += buf.length;
  totalGzip += gz;
  if (!rel.includes('vendor-')) appGzip += gz;
  console.log(
    `  ${rel.padEnd(44)} raw: ${(buf.length / 1024).toFixed(1)} KB | gzip: ${(gz / 1024).toFixed(1)} KB`,
  );
}

const totalGzipKb = totalGzip / 1024;
const appGzipKb = appGzip / 1024;
console.log(
  `\nApp JS gzip: ${appGzipKb.toFixed(1)} KB (budget <= ${MAX_APP_CHUNK_GZIP_KB} KB)`,
);
console.log(
  `Total initial JS raw: ${(totalRaw / 1024).toFixed(1)} KB | gzip: ${totalGzipKb.toFixed(1)} KB (budget <= ${MAX_TOTAL_INITIAL_GZIP_KB} KB)`,
);

if (appGzipKb > MAX_APP_CHUNK_GZIP_KB) {
  console.error(
    `FAIL: App JS gzip (${appGzipKb.toFixed(1)} KB) exceeds ${MAX_APP_CHUNK_GZIP_KB} KB budget!`,
  );
  process.exit(1);
}
if (totalGzipKb > MAX_TOTAL_INITIAL_GZIP_KB) {
  console.error(
    `FAIL: Total initial JS gzip (${totalGzipKb.toFixed(1)} KB) exceeds ${MAX_TOTAL_INITIAL_GZIP_KB} KB budget!`,
  );
  process.exit(1);
}
console.log('PASS: Within strict Home bundle budgets.');
