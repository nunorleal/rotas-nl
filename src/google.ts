import type { Coords, Route } from './model.ts'
import { pointValue } from './model.ts'
import { googleLink, isShortLink, parseDirections } from './links.ts'

export const browserKey = import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY as string | undefined
export const hasServerFunctions = import.meta.env.MODE !== 'pages'
const resolverUrl = import.meta.env.VITE_MAPS_RESOLVER_URL as string | undefined
export const canResolveShortLinks = !!resolverUrl || hasServerFunctions
async function post<T>(endpoint: string, data: unknown, token?: string): Promise<T> {
  const url = endpoint === 'resolve-link' && resolverUrl ? resolverUrl : hasServerFunctions ? '/api/' + endpoint : ''
  if (!url) {
    throw new Error(endpoint === 'resolve-link'
      ? 'Nesta versão, guarda o link encurtado como está ou cola o endereço completo do Google Maps para interpretar os pontos.'
      : 'Esta versão da aplicação não inclui os serviços Google do servidor.')
  }
  try {
    const response = await fetch(url, {
      method: 'POST', signal: AbortSignal.timeout(26000),
      credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(data),
    })
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('A função de servidor está indisponível.')
    const result = await response.json()
    if (!response.ok) throw new Error(result.error ?? 'O pedido falhou.')
    return result
  } catch (error) {
    throw new Error(error instanceof Error && error.name === 'Error' && error.message !== 'Failed to fetch'
      ? error.message : 'A ligação ao servidor está indisponível.')
  }
}

export async function interpretLink(input: string) {
  let url = googleLink(input)
  if (!url) throw new Error('Introduz um link HTTPS válido do Google Maps.')
  if (isShortLink(url)) {
    const result = await post<{ url: string }>('resolve-link', { url: input })
    url = googleLink(result.url)
    if (!url || isShortLink(url)) throw new Error('Não foi possível interpretar o link.')
  }
  return parseDirections(url)
}

type GoogleLocation = { latLng?: { latitude?: number; longitude?: number } }
type GoogleLeg = { distanceMeters?: number; duration?: string; startLocation?: GoogleLocation; endLocation?: GoogleLocation }
export type Computed = { path: Coords[]; markers: (Coords | undefined)[]; km: number; min: number; legs: { km: number; min: number }[] }

const pendingLocations = new Map<string, Promise<Coords>>()
export function geocodeAddress(address: string, token: string) {
  const key = token + address
  const previous = pendingLocations.get(key)
  if (previous) return previous
  const request = post<Coords>('geocode', { address }, token).finally(() => pendingLocations.delete(key))
  pendingLocations.set(key, request)
  return request
}

const pending = new Map<string, Promise<Computed>>()
export function routeKey(route: Route) {
  return JSON.stringify({
    points: [route.origin, ...route.waypoints, route.destination].map(pointValue),
    mode: route.mode, tolls: route.tolls, highways: route.highways, ferries: route.ferries,
  })
}
export function compute(route: Route, token: string) {
  const payload = routeKey(route)
  const key = token + payload
  const previous = pending.get(key)
  if (previous) return previous
  const request = post<{
    distanceMeters?: number; duration: string; polyline: { encodedPolyline: string }; legs: GoogleLeg[]
  }>('compute-route', JSON.parse(payload), token).then(data => {
    const location = (point?: GoogleLocation): Coords | undefined => {
      const value = point?.latLng
      return value ? { lat: value.latitude ?? 0, lng: value.longitude ?? 0 } : undefined
    }
    const minutes = (seconds = '0s') => Number.parseFloat(seconds) / 60
    return {
      path: decodePolyline(data.polyline.encodedPolyline), km: (data.distanceMeters ?? 0) / 1000, min: minutes(data.duration),
      markers: [...data.legs.map(leg => location(leg.startLocation)), location(data.legs.at(-1)?.endLocation)],
      legs: data.legs.map(leg => ({ km: (leg.distanceMeters ?? 0) / 1000, min: minutes(leg.duration) })),
    }
  }).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}
function decodePolyline(encoded: string): Coords[] {
  const path: Coords[] = []
  let cursor = 0, latitude = 0, longitude = 0
  function next() {
    let result = 0, shift = 0, byte: number
    do {
      if (cursor >= encoded.length || shift > 30) throw new Error('A geometria devolvida pela Google é inválida.')
      byte = encoded.charCodeAt(cursor++) - 63
      result |= (byte & 31) << shift
      shift += 5
    } while (byte >= 32)
    return result & 1 ? ~(result >> 1) : result >> 1
  }
  while (cursor < encoded.length) {
    latitude += next()
    longitude += next()
    path.push({ lat: latitude / 1e5, lng: longitude / 1e5 })
  }
  return path
}

let mapLoader: Promise<typeof google.maps> | undefined
export function loadMaps(): Promise<typeof google.maps> {
  if (!browserKey) return Promise.reject(new Error('A chave do mapa ainda não está configurada.'))
  if (mapLoader) return mapLoader
  mapLoader = new Promise<typeof google.maps>((resolve, reject) => {
    const mapWindow = window as Window & { rotasMapsReady?: () => void; gm_authFailure?: () => void }
    const script = document.createElement('script')
    const timer = setTimeout(() => fail('O mapa Google demorou demasiado a carregar.'), 15000)
    function clear() { clearTimeout(timer); delete mapWindow.rotasMapsReady }
    function fail(message: string) { clear(); script.remove(); mapLoader = undefined; reject(new Error(message)) }
    mapWindow.rotasMapsReady = () => { clear(); resolve(google.maps) }
    mapWindow.gm_authFailure = () => {
      fail('A chave do mapa foi recusada pela Google.')
      window.dispatchEvent(new Event('rotas-map-auth-failure'))
    }
    script.async = true
    script.src = 'https://maps.googleapis.com/maps/api/js?' + new URLSearchParams({
      key: browserKey, v: 'weekly', loading: 'async', callback: 'rotasMapsReady', language: 'pt-PT',
    })
    script.onerror = () => fail('O mapa Google está indisponível.')
    document.head.appendChild(script)
  })
  return mapLoader
}
