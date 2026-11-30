import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  srcDir: 'src',
  publicDir: path.resolve(__dirname, 'public'),
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    plugins: [tailwindcss() as any],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, 'src'),
      },
    },
  }),
  manifest: {
    name: 'Parakh360',
    description:
      'AI-powered pre-purchase intelligence: specification verification, packaged-food label checking, buyer risk alerts, and ownership-cost analysis.',
    version: '0.1.0',
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    permissions: ['sidePanel', 'tabs', 'storage'],
    host_permissions: [
      'http://localhost:8000/*',
      'http://127.0.0.1:8000/*',
    ],
    action: {
      default_title: 'Open Parakh360 Side Panel',
    },
  },
});
