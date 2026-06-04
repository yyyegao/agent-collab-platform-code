import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3003,  // 2026-06-03 改：写死 3003（之前 3000 漂移到 3003，再重启会变回去）
    strictPort: true,  // 端口被占就报错，不漂移
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})