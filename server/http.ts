import type { IncomingMessage, ServerResponse } from 'node:http'
import { createClient } from '@supabase/supabase-js'

export function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}
export async function input(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (req.method !== 'POST') { json(res, 405, { error: 'Método indisponível.' }); return }
  try {
    const raw = req.body
    const chunks: Buffer[] = []
    let size = 0
    if (raw === undefined) {
      for await (const chunk of req) {
        const buffer = Buffer.from(chunk)
        size += buffer.length
        if (size > 20000) throw new Error()
        chunks.push(buffer)
      }
    }
    const serialized = raw === undefined ? Buffer.concat(chunks).toString() : typeof raw === 'string' ? raw : JSON.stringify(raw)
    if (Buffer.byteLength(serialized) > 20000) throw new Error()
    const payload: unknown = JSON.parse(serialized)
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error()
    return payload as Record<string, unknown>
  } catch {
    json(res, 400, { error: 'Pedido inválido.' })
  }
}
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
