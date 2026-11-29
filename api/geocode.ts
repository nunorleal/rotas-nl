import type { IncomingMessage, ServerResponse } from 'node:http'
import { input, json } from '../server/http.ts'
import { authorizeRoutes } from '../server/google-auth.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const body = await input(req, res)
  if (!body) return
  const address = typeof body.address === 'string' ? body.address.trim() : ''
  if (!address || address.length > 300) return json(res, 400, { error: 'Introduz um endereço válido.' })
  const key = process.env.GOOGLE_GEOCODING_SERVER_KEY
  if (!key) return json(res, 503, { error: 'A localização de endereços ainda não está configurada.' })
  try {
    if (!await authorizeRoutes(req, res, key)) return
    const params = new URLSearchParams({ address, key, language: 'pt-PT' })
    const response = await fetch('https://maps.googleapis.com/maps/api/geocode/json?' + params, {
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) return json(res, 502, { error: 'A localização de endereços está indisponível.' })
    const data = await response.json()
    if (data.status === 'ZERO_RESULTS') return json(res, 422, { error: 'A Google não encontrou este endereço.' })
    if (data.status !== 'OK') return json(res, 502, { error: 'A localização de endereços está indisponível.' })
    if (data.results.length !== 1 || data.results[0].partial_match) {
      return json(res, 422, { error: 'A Google encontrou uma localização ambígua. Introduz um endereço mais específico.' })
    }
    const point = data.results[0].geometry?.location
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) {
      return json(res, 422, { error: 'A Google não devolveu coordenadas para este endereço.' })
    }
    return json(res, 200, point)
  } catch {
    return json(res, 502, { error: 'A integração Google está temporariamente indisponível.' })
  }
}
