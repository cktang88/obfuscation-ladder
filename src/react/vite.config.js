import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// MINIFY is set by build.mjs: 'oxc' (Vite default) for level 3, 'terser' for levels 4 and 5.
export default defineConfig({
  root: new URL('.', import.meta.url).pathname,
  base: './',
  plugins: [react()],
  build: {
    sourcemap: false,
    minify: process.env.MINIFY || true,
    emptyOutDir: true,
  },
});
