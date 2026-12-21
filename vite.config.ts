import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5175,
    host: true
  },
  build: {
    target: 'es2022'
  },
  worker: {
    format: 'es'
  }
});
