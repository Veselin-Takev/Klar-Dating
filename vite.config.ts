import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const disableHmr = process.env.DISABLE_HMR === 'true';

const suppressDisabledHmrClientPlugin = {
  name: 'suppress-disabled-hmr-client',
  apply: 'serve' as const,
  transform(code: string, id: string) {
    if (!disableHmr) return null;
    if (!id.includes('@vite/client') && !id.includes('vite/dist/client/client.mjs')) return null;
    const next = code.replace(
      'transport.connect(createHMRHandler(handleMessage));',
      '/* HMR disabled via DISABLE_HMR=true */',
    );
    return next !== code ? { code: next, map: null } : null;
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), suppressDisabledHmrClientPlugin],
  server: {
    hmr: !disableHmr,
    ws: disableHmr ? false : undefined,
    allowedHosts: true,
  },
  build: {
    outDir: 'dist',
    manifest: true,
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-motion', test: /node_modules\/(motion|framer-motion)/, priority: 30 },
            { name: 'vendor-sentry', test: /node_modules\/@sentry/, priority: 28 },
            { name: 'vendor-i18n', test: /node_modules\/(i18next|react-i18next)/, priority: 26 },
            { name: 'vendor-lucide', test: /node_modules\/lucide-react/, priority: 24 },
            { name: 'vendor-d3', test: /node_modules\/d3/, priority: 22 },
          ],
        },
      },
    },
  },
});
