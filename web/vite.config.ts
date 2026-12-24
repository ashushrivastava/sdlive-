import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Dev: the React app runs on 5173 and forwards /api to the FastAPI server on 8000.
// Prod: FastAPI serves the built files from web/dist, so there is one service to deploy.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:8000' } },
})
