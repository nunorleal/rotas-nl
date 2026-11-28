import type { IncomingMessage, ServerResponse } from 'node:http'
import { json } from '../server/http.ts'

export default function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Método indisponível.' })
  return json(res, 200, {
    routes: !!(process.env.GOOGLE_ROUTES_SERVER_KEY && process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY),
    geocoding: !!(process.env.GOOGLE_GEOCODING_SERVER_KEY && process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY),
  })
}
