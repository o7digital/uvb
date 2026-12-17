import { build } from 'esbuild';
import { copyFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

await build({
  entryPoints: { mindmap: 'browser.tsx', 'channel-manager': 'channel-browser.tsx', mailing: 'mailing-browser.tsx' },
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
execFileSync(process.execPath, ['node_modules/@tailwindcss/cli/dist/index.mjs', '-i', 'mailing.css', '-o', '../public/mailing.css', '--minify'], { stdio: 'inherit' });
