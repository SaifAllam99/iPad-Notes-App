// Run before publishing: node scripts/stamp.mjs
// Puts a fingerprint of all app files into sw.js so iPads pick up the new version.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sw = readFileSync('sw.js', 'utf8');
const list = [...sw.matchAll(/'([^']+\.(?:html|css|js|png|webmanifest))'/g)].map((m) => m[1]);
const hash = createHash('sha256');
for (const f of list) hash.update(readFileSync(f));
const v = hash.digest('hex').slice(0, 10);
writeFileSync('sw.js', sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${v}';`));
console.log('sw.js version', v);
