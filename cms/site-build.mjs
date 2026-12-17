import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { astroPages } from '../astro/src/official/catalog.mjs';
import { directusClient } from './directus.mjs';
import { inspectPage, pageId, mediaFields, maxVideo } from './content.mjs';

export default function studioBuild() {
  return {
    name: 'uvb-studio',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const pages = Object.entries(astroPages).map(([path, page]) => ({ path, title: page.title, id: pageId(path) }));
        const output = fileURLToPath(dir);
        const studio = join(output, '_studio');
        await mkdir(join(studio, 'pages'), { recursive: true });
        const records = new Map();
        const images = new Map();
        const social = new Map();
        if (process.env.UVB_DIRECTUS_URL) {
          const credential = process.env.UVB_DIRECTUS_READ_TOKEN;
          if (!credential) throw new Error('UVB_DIRECTUS_READ_TOKEN is missing');
          const api = directusClient(process.env.UVB_DIRECTUS_URL, credential);
          for (const row of await api('/items/uvb_publications?fields=id,published&limit=100')) {
            records.set(row.id, row.published ?? {});
          }
          for (const row of await api('/items/uvb_social_profiles?fields=id,url&limit=10')) {
            social.set(row.id, row.url);
          }
          const ids = new Set([...records.values()].flatMap(fields =>
            Object.values(fields).filter(field => mediaFields.has(field.type)).map(field => field.value)));
          if (ids.size) await mkdir(join(output, '_cms'), { recursive: true });
          for (const id of ids) {
            if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('Invalid Directus asset reference');
            const response = await api('/assets/' + id, { raw: true, timeout: 90000 });
            const mime = response.headers.get('content-type')?.split(';')[0];
            const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm' }[mime];
            if (!ext) throw new Error('Invalid CMS asset type');
            const bytes = Buffer.from(await response.arrayBuffer());
            if (bytes.length > (mime.startsWith('video/') ? maxVideo : 12000000)) throw new Error('CMS media exceeds the size limit');
            const name = createHash('sha256').update(bytes).digest('hex').slice(0, 24) + '.' + ext;
            await writeFile(join(output, '_cms', name), bytes);
            images.set(id, '/_cms/' + name);
          }
        }
        const knowledge = [];
        for (const page of pages) {
          const filename = join(output, page.path.slice(1), 'index.html');
          const original = await readFile(filename, 'utf8');
          const edited = inspectPage(original, page.path, records.get(page.id), { images, social });
          if (edited.html !== original) await writeFile(filename, edited.html);
          const { html, fields, footerContacts } = inspectPage(original, page.path, records.get(page.id), { annotate: true, images, social });
          await writeFile(join(studio, 'pages', page.id + '.html'), html);
          if (!page.path.startsWith('/tampico/')) {
            const text = [...Object.values(fields).filter(field => field.type === 'text' && field.text).map(field => field.text), ...footerContacts].join('\n');
            knowledge.push({ path: page.path, title: page.title, text });
          }
        }
        await writeFile(join(studio, 'pages.json'), JSON.stringify(pages));
        await writeFile(join(studio, 'knowledge.json'), JSON.stringify(knowledge));
        logger.info(pages.length + ' pages available in UVB Studio');
      },
    },
  };
}
