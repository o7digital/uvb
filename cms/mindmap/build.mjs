import { build } from 'esbuild';
import { copyFile } from 'node:fs/promises';

await build({
  entryPoints: { mindmap: 'browser.tsx', 'channel-manager': 'channel-browser.tsx' },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'eof',
  outdir: '../public',
});
await copyFile('mindmap.css', '../public/mindmap.css');
