import type { IncomingMessage, ServerResponse } from 'node:http'
import { input, json } from '../server/http.ts'
import { resolveLink } from '../server/resolve.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse) {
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
