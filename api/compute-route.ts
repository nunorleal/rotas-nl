import type { IncomingMessage, ServerResponse } from 'node:http'
import { input, json } from '../server/http.ts'
import { authorizeRoutes } from '../server/google-auth.ts'
import { coordinates } from '../src/model.ts'

const modes = new Map([
  ['driving', 'DRIVE'], ['two-wheeler', 'TWO_WHEELER'], ['walking', 'WALK'],
  ['bicycling', 'BICYCLE'], ['transit', 'TRANSIT'],
])
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const body = await input(req, res)
  if (!body) return
  const points: unknown[] = Array.isArray(body.points) ? body.points : []
  const mode = typeof body.mode === 'string' ? modes.get(body.mode) : undefined
  if (points.length < 2 || points.length > 27 ||
      !points.every((point): point is string => typeof point === 'string' && !!point.trim() && point.length <= 300) ||
      !mode || (mode === 'TRANSIT' && points.length > 2)) {
    return json(res, 400, { error: 'Revê os pontos e o tipo de transporte antes de calcular.' })
  }
  try {
    if (!await authorizeRoutes(req, res)) return
    const waypoints = points.map(point => {
      const coord = coordinates(point)
      return coord ? { location: { latLng: { latitude: coord.lat, longitude: coord.lng } } } : { address: point }
    })
    const routeModifiers = {
      avoidTolls: body.tolls === true, avoidHighways: body.highways === true, avoidFerries: body.ferries === true,
    }
    const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST', signal: AbortSignal.timeout(12000),
      headers: {
        'Content-Type': 'application/json', 'X-Goog-Api-Key': process.env.GOOGLE_ROUTES_SERVER_KEY!,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.distanceMeters,routes.legs.duration,routes.legs.startLocation,routes.legs.endLocation',
      },
      body: JSON.stringify({
        origin: waypoints[0], destination: waypoints.at(-1), intermediates: waypoints.slice(1, -1),
        travelMode: mode, languageCode: 'pt-PT', units: 'METRIC',
        ...(['DRIVE', 'TWO_WHEELER'].includes(mode) ? { routeModifiers } : {}),
      }),
    })
    if (!response.ok) return json(res, 502, { error: 'A Google não conseguiu calcular o percurso. Revê os pontos ou tenta novamente.' })
    const data = await response.json()
    if (!data.routes?.[0]) return json(res, 422, { error: 'A Google não encontrou um percurso para estes pontos.' })
    return json(res, 200, data.routes[0])
  } catch {
    return json(res, 502, { error: 'A integração Google está temporariamente indisponível.' })
  }
}
