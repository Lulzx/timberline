/** Copies only what the site serves into dist/. */
import { rmSync, mkdirSync, cpSync } from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(root, 'dist'); rmSync(out, { recursive: true, force: true }); mkdirSync(out);
for (const f of ['index.html', 'engine', 'game']) cpSync(path.join(root, f), path.join(out, f), { recursive: true }); console.log('built dist/');
