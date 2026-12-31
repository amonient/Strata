import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { offlinePlugin } from './scripts/offlinePlugin.ts'

export default defineConfig({
  // Relative addresses, because GitHub Pages serves the app from a folder.
  base: './',
  plugins: [react(), tailwindcss(), offlinePlugin()],
})
