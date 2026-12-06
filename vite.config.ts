import { defineConfig } from 'vite';

// Where the game is served from, for the link card's addresses (a card's picture must be given in full). On Vercel the
// build is told (VERCEL_PROJECT_PRODUCTION_URL); anywhere else set SITE_URL, e.g. SITE_URL=https://example.com npm run build.
// With neither, the addresses are left relative, which a browser follows and a card reader may not.
declare const process: { env: Record<string, string | undefined> };
const env = process.env;
const site = (env.SITE_URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '')).replace(/\/+$/, '');

export default defineConfig({
  base: './',
  server: { host: '127.0.0.1', port: 5210, strictPort: true },
  preview: { host: '127.0.0.1', port: 4210, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  plugins: [{ name: 'site-address', transformIndexHtml: (html) => html.replaceAll('%SITE%/', site ? `${site}/` : './') }],
});
