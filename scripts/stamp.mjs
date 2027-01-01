// Only for publishing: gives every script and the style sheet an address that changes with each version, because
// browsers keep files for some minutes and would otherwise run an old script with a new page.
import fs from 'node:fs';
import path from 'node:path';

export const stamp = (text, v) => text
  .replace(/((?:from|import)\s*\(?\s*)'(\.\/[\w-]+\.js)'/g, `$1'$2?v=${v}'`)
  .replace(/(new Worker\()'([\w-]+\.js)'/g, `$1'$2?v=${v}'`)
  .replace(/(new URL\()'(style\.css)'/g, `$1'$2?v=${v}'`)
  .replace(/((?:src|href)=)"([\w-]+\.(?:js|css))"/g, `$1"$2?v=${v}"`);

if (process.argv[2]) {
  const dir = process.argv[3] || 'public', v = process.argv[2].slice(0, 10);
  for (const f of fs.readdirSync(dir)) if (/\.(js|html)$/.test(f)) { const p = path.join(dir, f); fs.writeFileSync(p, stamp(fs.readFileSync(p, 'utf8'), v)); }
}
