import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // Relative assets work both on the Vite dev server and from Electron's packaged file URL.
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    // 端口被占时直接报错，而不是悄悄换到 5174。
    // 不同端口 = 不同 origin = 不同 localStorage，会让 LLM profile 看起来「丢了」。
    strictPort: true,
  },
});
