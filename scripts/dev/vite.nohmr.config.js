// Dev server for headless test harnesses: no HMR, so parallel edits to src/
// don't reload a page mid-run (files are still watched, so a NEW page load
// gets fresh modules). Usage:
//   npx vite --config scripts/dev/vite.nohmr.config.js --port 57xx --strictPort
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  server: { hmr: false, allowedHosts: true },
});
