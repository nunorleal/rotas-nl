import type { IncomingMessage, ServerResponse } from 'node:http'
import { createClient } from '@supabase/supabase-js'
import { json } from './http.ts'

export async function authorizeRoutes(req: IncomingMessage, res: ServerResponse, googleKey = process.env.GOOGLE_ROUTES_SERVER_KEY) {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY
  if (!url || !key || !googleKey) {
    json(res, 503, { error: 'O serviço Google ainda não está configurado.' })
    return false
  }
  const authorization = req.headers.authorization
  if (!authorization?.startsWith('Bearer ')) {
    json(res, 401, { error: 'Inicia sessão para calcular o percurso.' })
    return false
  }
  const supabase = createClient(url, key, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: user, error: authError } = await supabase.auth.getUser(authorization.slice(7))
  if (authError || !user.user) {
    json(res, 401, { error: 'A sessão expirou. Volta a iniciar sessão.' })
    return false
  }
  const { data, error } = await supabase.rpc('consume_route_request')
  if (error) {
    json(res, 503, { error: 'O controlo de pedidos está indisponível.' })
    return false
  }
  if (!data) {
    json(res, 429, { error: 'Atingiste o limite de cálculos. Tenta novamente mais tarde.' })
    return false
  }
  return true
}
