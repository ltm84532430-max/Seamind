import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  build: {
    target: 'chrome69',
  },
  server: {
    host: '0.0.0.0',
    port: 1421,
    strictPort: true,
  },
});
