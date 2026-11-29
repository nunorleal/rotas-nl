import type { IncomingMessage, ServerResponse } from 'node:http'
import { input, json } from '../server/http.ts'
import { resolveLink } from '../server/resolve.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const allowedOrigin = process.env.MAPS_RESOLVER_ORIGIN
  const origin = req.headers.origin
  if (allowedOrigin) {
    res.setHeader('Vary', 'Origin')
    if (origin !== allowedOrigin) return json(res, 403, { error: 'Origem não autorizada.' })
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin)
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      return res.end()
    }
  }
  const body = await input(req, res)
  if (!body) return
  if (typeof body.url !== 'string') return json(res, 400, { error: 'Link inválido.' })
  try {
    return json(res, 200, { url: await resolveLink(body.url) })
  } catch (error) {
    return json(res, 422, { error: error instanceof Error && error.name === 'Error' && !error.message.includes('fetch')
      ? error.message : 'O link não pôde ser resolvido. Podes preencher os pontos manualmente.' })
  }
}
