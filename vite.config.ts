import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
export default defineConfig({ root: fileURLToPath(new URL('./web', import.meta.url)), plugins: [react()], build: { outDir: fileURLToPath(new URL('./dist', import.meta.url)), emptyOutDir: true, target: 'es2022' }, server: { fs: { allow: [fileURLToPath(new URL('.', import.meta.url))] } } });
