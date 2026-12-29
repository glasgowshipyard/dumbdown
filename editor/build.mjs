/**
 * Bundles the editor into public/write/build, which is committed so the site
 * deploys with no build step. Run `npm run build:editor` after changing
 * anything in editor/ or the src/dumbdown*.js and markdown-converter.js files.
 */

import { build, context } from 'esbuild';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const outdir = 'public/write/build';
const watch = process.argv.includes('--watch');

// Every browser that can run the editor reads WOFF2, so skip KaTeX's fallbacks.
const woff2Only = {
  name: 'woff2-only',
  setup(b) {
    b.onLoad({ filter: /katex\.min\.css$/ }, async ({ path: file }) => ({
      contents: (await readFile(file, 'utf8')).replace(/,url\([^)]+\.(?:woff|ttf)\) format\("[^"]+"\)/g, ''),
      loader: 'css',
    }));
  },
};

const options = {
  entryPoints: { app: 'editor/main.js', 'app-style': 'editor/style.css', katex: 'katex/dist/katex.min.css' },
  outdir,
  bundle: true,
  splitting: true,
  format: 'esm',
  target: ['chrome123', 'firefox120', 'safari17.5'],
  minify: !watch,
  loader: { '.woff2': 'file' },
  // Already served from public/fonts, so link to it rather than ship a copy
  external: ['../../fonts/*'],
  assetNames: 'fonts/[name]',
  chunkNames: 'chunks/[name]-[hash]',
  legalComments: 'none',
  metafile: true,
  plugins: [woff2Only],
  logLevel: 'info',
};

/** The licences of everything we ship, in one file beside it. */
async function writeLicences(metafile) {
  const packages = new Set();
  for (const file of Object.keys(metafile.inputs)) {
    const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file);
    if (m) packages.add(m[1]);
  }
  const parts = [];
  for (const name of [...packages].sort()) {
    const dir = path.join('node_modules', name);
    const licence = (await readdir(dir)).find((f) => /^licen[cs]e/i.test(f));
    if (!licence) throw new Error(`No licence file in ${name}`);
    parts.push(`${name}\n${'='.repeat(name.length)}\n\n${(await readFile(path.join(dir, licence), 'utf8')).trim()}\n`);
  }
  await writeFile(path.join(outdir, 'LICENCES.txt'), parts.join('\n\n'));
}

await rm(outdir, { recursive: true, force: true });
if (watch) {
  await (await context(options)).watch();
} else {
  const { metafile } = await build(options);
  await writeLicences(metafile);
}
