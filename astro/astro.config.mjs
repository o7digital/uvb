import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import studioBuild from '../cms/site-build.mjs';

export default defineConfig({
  site: 'https://uvb.edu.mx',
  output: 'static',
  integrations: [sitemap({ filter: page => !new URL(page).pathname.startsWith('/tampico/') }), studioBuild()],
});
