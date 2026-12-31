import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DOCS_DIR = path.join(ROOT, 'docs');

async function buildPages() {
  await fs.rm(DOCS_DIR, { recursive: true, force: true });
  await fs.mkdir(path.join(DOCS_DIR, 'data'), { recursive: true });

  const publicFiles = await fs.readdir(PUBLIC_DIR);
  for (const file of publicFiles) {
    const src = path.join(PUBLIC_DIR, file);
    const stat = await fs.stat(src);
    if (stat.isFile()) {
      await fs.copyFile(src, path.join(DOCS_DIR, file));
    }
  }

  await fs.copyFile(
    path.join(ROOT, 'lib', 'curator.mjs'),
    path.join(DOCS_DIR, 'curator.mjs')
  );
  await fs.copyFile(
    path.join(ROOT, 'data', 'seed.json'),
    path.join(DOCS_DIR, 'data', 'seed.json')
  );
  await fs.writeFile(path.join(DOCS_DIR, '.nojekyll'), '', 'utf8');

  console.log('Built GitHub Pages static bundle into docs/');
}

buildPages();
