import { currentOpenRoute, openRouteFingerprint, openRoutePathLimit, type Coords, type OpenRouteEstimate, type Route } from './model.ts'

const keyStorage = 'rotas-nl-openrouteservice-key'
export const heiGitAccount = 'https://account.heigit.org/'
const profiles = {
  driving: 'driving-car', 'two-wheeler': 'driving-car', bicycling: 'cycling-regular', walking: 'foot-walking', transit: '',
}

export function openRouteKey() {
  try { return localStorage.getItem(keyStorage) ?? '' }
  catch { return '' }
}
export function validOpenRouteKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > 0 && key.length <= 512 && !/[^!-~]/.test(key)
}
export function saveOpenRouteKey(value: string) {
  const key = value.trim()
  if (key && !validOpenRouteKey(key)) throw new Error('A chave contém caracteres inválidos.')
  if (key) localStorage.setItem(keyStorage, key)
  else localStorage.removeItem(keyStorage)
}
export function needsRoadCalculation(route: Route) {
  return !!profiles[route.mode] && route.waypoints.length <= 48 &&
    !currentOpenRoute(route) && !route.tracks.some(track => track.length > 1) &&
    [route.origin, ...route.waypoints, route.destination].every(point => point.coords)
}
export async function identifyLocality(coords: Coords, key: string) {
  const params = new URLSearchParams({
    'point.lat': coords.lat.toFixed(2), 'point.lon': coords.lng.toFixed(2),
    'boundary.circle.radius': '5', layers: 'locality,localadmin', size: '1',
  })
  const response = await fetch('https://api.heigit.org/pelias/v1/reverse?' + params, {
    headers: { Authorization: key }, credentials: 'omit', referrerPolicy: 'no-referrer',
    redirect: 'error', signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw new Error('Não foi possível consultar a localidade.')
  const { features } = await response.json() as { features?: { properties?: { name?: unknown } }[] }
  const name = features?.[0]?.properties?.name
  return typeof name === 'string' ? name.trim().slice(0, 180) : ''
}

const finitePositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

export async function roadCostMatrix(points: Coords[], key: string, mode: Route['mode'],
  metric: 'distance' | 'duration', signal?: AbortSignal): Promise<number[][]> {
  const profile = profiles[mode]
  if (!profile) throw new Error('O openrouteservice não calcula percursos de transportes públicos.')
  const timeout = AbortSignal.timeout(20000)
  const response = await fetch('https://api.heigit.org/openrouteservice/v2/matrix/' + profile, {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    headers: { Authorization: key, 'Content-Type': 'application/json' },
    signal: signal && AbortSignal.any ? AbortSignal.any([signal, timeout]) : timeout,
    body: JSON.stringify({ locations: points.map(({ lat, lng }) => [lng, lat]), metrics: [metric] }),
  }).catch(() => { throw new Error('Não foi possível ligar ao openrouteservice. Tenta novamente.') })
  if (response.status === 401 || response.status === 403) throw new Error('Confirma a chave e o limite disponível na conta HeiGIT.')
  if (response.status === 429) throw new Error('O limite de pedidos do openrouteservice foi atingido.')
  if (!response.ok) throw new Error('Não foi possível comparar os percursos entre estes pontos.')
  const matrices = await response.json() as { distances?: unknown[][]; durations?: unknown[][] }
  const costs = metric === 'distance' ? matrices.distances : matrices.durations
  if (!Array.isArray(costs) || costs.length !== points.length ||
    costs.some(row => !Array.isArray(row) || row.length !== points.length ||
      row.some(cost => cost !== null && !finitePositive(cost)))) {
    throw new Error('O openrouteservice devolveu resultados incompletos para estes pontos.')
  }
  return costs.map(row => row.map(cost => finitePositive(cost) ? cost : Infinity))
}

type Measure = { distance?: unknown; duration?: unknown }
type Feature = { geometry?: { type?: string; coordinates?: unknown[] }; properties?: { summary?: Measure; segments?: Measure[] } }

const pending = new Map<string, Promise<OpenRouteEstimate>>()
const pointNotFound = 2010
const widerRoadSearchMetres = 1000

async function roadErrorCode(response: Response): Promise<number | undefined> {
  const body = await response.json().catch(() => undefined) as { error?: { code?: number } } | undefined
  return body?.error?.code
}

export async function calculateOpenRoute(route: Route, key: string, preference: 'shortest' | 'recommended' | undefined = route.roadPreference): Promise<OpenRouteEstimate> {
  const profile = profiles[route.mode]
  if (!profile) throw new Error('O openrouteservice não calcula percursos de transportes públicos.')
  const points = [route.origin, ...route.waypoints, route.destination].map(point => point.coords)
  if (points.length > 50) throw new Error('O openrouteservice aceita até 50 pontos por trajeto.')
  if (points.some(point => !point)) throw new Error('Inclui coordenadas na partida, destino e em todas as paragens.')
  const coordinates = (points as Coords[]).map(({ lat, lng }) => [lng, lat])
  const avoids = [
    route.ferries && 'ferries',
    profile === 'driving-car' && route.highways && 'highways',
    profile === 'driving-car' && route.tolls && 'tollways',
  ].filter(Boolean)
  const fingerprint = openRouteFingerprint(route)
  const pendingKey = key + ':' + fingerprint + ':' + (preference ?? '')
  const previous = pending.get(pendingKey)
  if (previous) return previous
  const request = (async () => {
    const signal = AbortSignal.timeout(20000)
    const body = { coordinates, units: 'm', ...(preference ? { preference } : {}),
      ...(avoids.length ? { options: { avoid_features: avoids } } : {}) }
    const directions = (payload: typeof body & { radiuses?: number[] }) => fetch('https://api.heigit.org/openrouteservice/v2/directions/' + profile + '/geojson', {
      method: 'POST', signal, credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: 'error', headers: { Authorization: key, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => { throw new Error('Não foi possível ligar ao openrouteservice. Tenta novamente.') })

    let response = await directions(body)
    let code = response.status === 404 ? await roadErrorCode(response) : undefined
    if (code === pointNotFound && profile === 'driving-car') {
      response = await directions({ ...body, radiuses: [widerRoadSearchMetres] })
      code = response.status === 404 ? await roadErrorCode(response) : undefined
    }
    if (response.status === 401 || response.status === 403) throw new Error('Confirma a chave e o limite disponível na conta HeiGIT.')
    if (response.status === 429) throw new Error('O limite de pedidos do openrouteservice foi atingido.')
    if (code === pointNotFound) throw new Error('O openrouteservice não encontrou uma estrada acessível perto de um dos pontos. Experimenta escolher um acesso pela estrada ou preencher a distância e a duração em «Distância e tempo».')
    if (code === 2009) throw new Error('O openrouteservice não encontrou um percurso por estrada entre estes pontos com as preferências selecionadas.')
    if (!response.ok) throw new Error('O openrouteservice não conseguiu calcular este trajeto. Revê os pontos e as preferências.')

    const { features } = await response.json() as { features?: Feature[] }
    const feature = features?.[0], geometry = feature?.geometry, summary = feature?.properties?.summary
    const segments = feature?.properties?.segments
    if (geometry?.type !== 'LineString' || !Array.isArray(geometry.coordinates) ||
        geometry.coordinates.length < 2 || geometry.coordinates.length > openRoutePathLimit ||
        !finitePositive(summary?.distance) || !finitePositive(summary?.duration) ||
        !Array.isArray(segments) || segments.length !== points.length - 1 ||
        segments.some(leg => !finitePositive(leg?.distance) || !finitePositive(leg?.duration))) {
      throw new Error('A resposta do openrouteservice está incompleta ou excede o tamanho suportado.')
    }
    const path = geometry.coordinates.map(point => {
      if (!Array.isArray(point) || typeof point[0] !== 'number' || !(Math.abs(point[0]) <= 180) ||
          typeof point[1] !== 'number' || !(Math.abs(point[1]) <= 90)) {
        throw new Error('O openrouteservice devolveu coordenadas inválidas.')
      }
      return { lng: point[0], lat: point[1] }
    })
    return {
      fingerprint, path, distance: summary.distance / 1000, duration: summary.duration / 60,
      legs: (segments as { distance: number; duration: number }[]).map(leg => ({
        distance: leg.distance / 1000, duration: leg.duration / 60,
      })),
    }
  })().finally(() => pending.delete(pendingKey))
  pending.set(pendingKey, request)
  return request
}
