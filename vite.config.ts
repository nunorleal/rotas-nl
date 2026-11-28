import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import resolve from './api/resolve-link.ts'
import compute from './api/compute-route.ts'
import geocode from './api/geocode.ts'
import status from './api/status.ts'

function localFunctions(): Plugin {
  const handlers = new Map([
    ['/api/resolve-link', resolve], ['/api/compute-route', compute], ['/api/geocode', geocode], ['/api/status', status],
  ])
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const handler = handlers.get(req.url?.split('?')[0] ?? '')
    if (!handler) { next(); return }
    void Promise.resolve().then(() => handler(req, res)).catch(next)
  }
  return {
    name: 'rotas-nl-local-functions',
    configResolved(config) {
      const env = loadEnv(config.mode, config.envDir, '')
      for (const key of ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'GOOGLE_ROUTES_SERVER_KEY', 'GOOGLE_GEOCODING_SERVER_KEY']) {
        if (!process.env[key] && env[key]) process.env[key] = env[key]
      }
    },
    configureServer(server) { server.middlewares.use(middleware) },
    configurePreviewServer(server) { server.middlewares.use(middleware) },
  }
}

export default defineConfig({ plugins: [react(), tailwind(), localFunctions()] })
