import { defineConfig } from 'vite';
import { resolve } from 'node:path';

/**
 * Build séparé au format IIFE autonome pour le Content Script MV3 :
 * zéro `import` externe et aucune pollution de l'objet global `window`.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    rollupOptions: {
      input: resolve(__dirname, 'src/content/orderScanner.ts'),
      output: {
        format: 'iife',
        entryFileNames: 'content/orderScanner.js',
        inlineDynamicImports: true,
      },
    },
  },
});
