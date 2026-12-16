import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { cspHeader } from './server/csp.mjs'

function cspPlugin() {
  return {
    name: 'levels-csp',
    configureServer(server) {
      server.middlewares.use((_req, res, next) => {
        const send = res.send;
        res.send = function (body: any) {
          if (typeof body === 'string' && (body.includes('<html') || body.includes('<!DOCTYPE'))) {
            res.setHeader('Content-Security-Policy', cspHeader());
          }
          return send.call(this, body);
        };
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cspPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5176,
    strictPort: false,
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
})
