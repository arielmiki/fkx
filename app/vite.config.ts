import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// host 0.0.0.0 so phones and the TV can reach it over Tailscale / LAN
export default defineConfig({
  plugins: [react()],
  // fs.allow '..' so the demo can import the SQL migration; pglite ships its own wasm
  server: { host: true, port: 5173, allowedHosts: true, fs: { allow: ['..'] } },
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  preview: { host: true, port: 4173, allowedHosts: true },
})
