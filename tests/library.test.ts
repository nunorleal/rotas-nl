import assert from 'node:assert/strict'
import test from 'node:test'
import { directionsUrl, emailAccessCredentials, googleLink, myMapsExportUrl, parseDirections, wazeUrl } from '../src/links.ts'
import { clearStaleOpenRoute, createEntity, currentOpenRoute, defaultCategories, duplicateRoute, km, newPoint, newRoute, newTrip, normalize, openUrl, recoverLinkCoordinates, totals, travelSummary, tripRoutes, withOpenRoute } from '../src/model.ts'
import { calculateOpenRoute, roadCostMatrix } from '../src/openrouteservice.ts'
import { shortestPointPath } from '../src/pointPath.ts'
import { resolveLink } from '../server/resolve.ts'
import { cloudPayload, cloudTable, deleteItem, entryKey, libraryFrom, receiveCloud, recoverItem, saveChanges, type State, type RecordValue } from '../src/storage.ts'
import { csvCell, exportRoute, readBackup } from '../src/transfer.ts'

test('abre o destino no Waze e dá prioridade às coordenadas', () => {
  const pinned = new URL(wazeUrl({ label: 'Praça do Município', coords: { lat: 38.7088, lng: -9.1367 } }))
  assert.equal(pinned.origin + pinned.pathname, 'https://waze.com/ul')
  assert.deepEqual(Object.fromEntries(pinned.searchParams), { ll: '38.7088,-9.1367', navigate: 'yes' })
  const named = new URL(wazeUrl({ label: '  Praça do Município, Lisboa  ' }))
  assert.deepEqual(Object.fromEntries(named.searchParams), { q: 'Praça do Município, Lisboa', navigate: 'yes' })
  assert.equal(wazeUrl({ label: ' ' }), '')
})

test('importa links My Maps apenas pelo identificador no ponto de exportação da Google', () => {
  const id = 'Mapa-Exemplo_1234'
  const expected = 'https://www.google.com/maps/d/kml?mid=' + id + '&forcekml=1'
  assert.equal(myMapsExportUrl('https://www.google.com/maps/d/u/0/edit?mid=' + id + '&ll=44%2C0&z=7'), expected)
  assert.equal(myMapsExportUrl('https://www.google.com/maps/d/viewer?mid=' + id), expected)
  assert.equal(myMapsExportUrl('https://www.google.com/maps/d/edit?mid=' + id + '&mid=outro-mapa'), undefined)
  assert.equal(myMapsExportUrl('https://www.google.com.invalid/maps/d/viewer?mid=' + id), undefined)
  assert.equal(myMapsExportUrl('https://www.google.com/maps/dir/?mid=' + id), undefined)
})

test('sincroniza pontos independentes e inclui-os nas cópias de segurança', async () => {
  const state: State = {}
  const point = { ...createEntity(), name: '', coords: { lat: 47.4617142, lng: 8.5508599 },
    notes: 'Entrada pela praça.\nVisitar de manhã.', favorite: true, color: 'Azul', tripIds: [newTrip().id, newTrip().id] }
  const kind = 'saved_points'
  const key = entryKey(kind, point.id)
  saveChanges(state, [{ kind, value: point }], true)
  const record = state[key]
  assert.equal(cloudTable(kind), 'user_settings')
  const row = { id: point.id, revision: 1, mutation: record.mutation!, payload: cloudPayload(record) }
  receiveCloud(state, cloudTable(kind), row, record.mutation, true)
  assert.equal(state[key].mutation, undefined)
  const otherDevice: State = {}
  receiveCloud(otherDevice, cloudTable(kind), row)
  const library = libraryFrom(otherDevice)
  assert.deepEqual(library.saved_points, libraryFrom(state).saved_points)
  assert.equal(library.saved_points[0].notes, point.notes)
  assert.equal(library.saved_points[0].favorite, true)
  assert.deepEqual(library.user_settings, [])
  const backup = new File([JSON.stringify({ app: 'Rotas NL', version: 1, library })], 'pontos.json')
  assert.deepEqual((await readBackup(backup)).library.saved_points, library.saved_points)
  deleteItem(state, kind, point.id, true)
  assert.equal(state[key].value.deleted, true)
  recoverItem(state, kind, point.id, true)
  assert.equal(state[key].value.deleted, false)
})

test('sincroniza pastas de pontos e conserva a organização nas cópias de segurança', async () => {
  const state: State = {}
  const folder = { ...createEntity(), name: 'Miradouros' }
  const point = { ...createEntity(), name: 'Ponto de visita', coords: { lat: 39.65, lng: -8.81 }, folderId: folder.id }
  saveChanges(state, [{ kind: 'point_folders', value: folder }, { kind: 'saved_points', value: point }], true)
  const otherDevice: State = {}
  for (const entry of Object.values(state)) {
    assert.equal(cloudTable(entry.kind), 'user_settings')
    receiveCloud(otherDevice, 'user_settings', {
      id: entry.value.id, revision: 1, mutation: entry.mutation!, payload: cloudPayload(entry),
    })
  }
  const library = libraryFrom(otherDevice)
  assert.deepEqual(library.point_folders, libraryFrom(state).point_folders)
  assert.equal(library.saved_points[0].folderId, folder.id)
  assert.deepEqual(library.user_settings, [])
  const backup = new File([JSON.stringify({ app: 'Rotas NL', version: 1, library })], 'pastas.json')
  assert.deepEqual((await readBackup(backup)).library, library)
  deleteItem(otherDevice, 'point_folders', folder.id, false)
  assert.equal(libraryFrom(otherDevice).saved_points[0].folderId, folder.id)
  recoverItem(otherDevice, 'point_folders', folder.id, false)
  assert.equal(libraryFrom(otherDevice).point_folders[0].deleted, false)
})

test('recupera eliminações encadeadas e conserva as associações alteradas depois', () => {
  const state: State = {}
  const trip = newTrip()
  const anotherTrip = newTrip()
  const category = defaultCategories[0]
  const first = { ...newRoute(), tripId: trip.id, stage: 'Dia 2', categoryId: category.id }
  const second = { ...newRoute(), tripId: trip.id, stage: 'Dia 3' }
  const route = (id: string) => state[entryKey('routes', id)].value
  saveChanges(state, [{ kind: 'trips', value: trip }, { kind: 'trips', value: anotherTrip },
    { kind: 'routes', value: first }, { kind: 'routes', value: second }], true)
  deleteItem(state, 'routes', first.id, true)
  deleteItem(state, 'trips', trip.id, true)
  deleteItem(state, 'categories', category.id, true)
  recoverItem(state, 'routes', first.id, true)
  assert.equal(route(first.id).tripId, '')
  assert.equal(route(first.id).categoryId, '')
  const moved = { ...second, tripId: anotherTrip.id }
  saveChanges(state, [{ kind: 'routes', value: moved }], true)
  recoverItem(state, 'categories', category.id, true)
  recoverItem(state, 'trips', trip.id, true)
  assert.equal(route(first.id).deleted, false)
  assert.equal(route(first.id).tripId, trip.id)
  assert.equal(route(first.id).stage, 'Dia 2')
  assert.equal(route(first.id).categoryId, category.id)
  assert.equal(route(second.id).tripId, anotherTrip.id)
  assert.equal(route(first.id).removedTrip, undefined)
  assert.equal(route(first.id).removedCategory, undefined)
})

test('aceita apenas links de acesso do projeto Supabase configurado', () => {
  const project = 'https://project.supabase.co'
  const hash = 'pkce_' + 'a'.repeat(64)
  const link = project + '/auth/v1/verify?type=magiclink&token=' + hash
  assert.deepEqual(emailAccessCredentials(' ' + link + '&redirect_to=https://example.com ', project + '/'),
    { token_hash: hash, type: 'magiclink' })
  assert.deepEqual(emailAccessCredentials(link.replace('magiclink&token=', 'signup&token_hash='), project),
    { token_hash: hash, type: 'signup' })
  assert.equal(emailAccessCredentials(link.replace(project, project + '.example.com'), project), undefined)
  assert.equal(emailAccessCredentials(link.replace('magiclink', 'email_change'), project), undefined)
  assert.equal(emailAccessCredentials(link.replace(hash, '123456'), project), undefined)
  assert.equal(emailAccessCredentials('https://example.com/#access_token=' + hash, project), undefined)
})

test('preserva exatamente o URL original, incluindo as passagens', () => {
  const url = 'https://www.google.com/maps/dir/?api=1&origin=Porto&destination=Faro&waypoints=Viseu%7CBeja&travelmode=driving'
  const route = { ...newRoute(), originalUrl: url }
  assert.equal(openUrl(route), url)
  assert.deepEqual(parseDirections(googleLink(url)!), { origin: 'Porto', destination: 'Faro', waypoints: ['Viseu', 'Beja'] })
})
test('interpreta o caminho e preserva a ordem, sem extrair dados opacos', () => {
  const url = googleLink('https://www.google.pt/maps/dir/Vila+Real/R%C3%A9gua/Lamego/@41.1,-7.8,9z/data=!4m2')!
  assert.deepEqual(parseDirections(url), { origin: 'Vila Real', destination: 'Lamego', waypoints: ['Régua'] })
  const unknown = googleLink('https://www.google.com/maps/place/Portugal/@38,-9,5z')!
  assert.deepEqual(parseDirections(unknown), { origin: '', destination: '', waypoints: [] })
})
test('associa coordenadas explícitas aos pontos, sem usar o centro do mapa', () => {
  const a = '!1m5!1m1!1splaceA!2m2!1d-8.25!2d40.25'
  const b = '!1m5!1m1!1splaceB!2m2!1d-9.25!2d41.25'
  const url = (path: string) => new URL('https://www.google.com/maps/dir/' + path + '/@39,-9,8z/data%3D!4m14!4m13' + a + b + '!3e0')
  assert.deepEqual(parseDirections(url('A/B')).coordinates, [{ lat: 40.25, lng: -8.25 }, { lat: 41.25, lng: -9.25 }])
  const shared = new URL(url('A/B').href.replace('!4m14', '!3m1!4b1!4m14'))
  assert.deepEqual(parseDirections(shared), parseDirections(url('A/B')))
  assert.equal(parseDirections(url('A/C/B')).coordinates, undefined)
  assert.equal(parseDirections(url('A//B')).coordinates, undefined)
  const legacy = {
    ...newRoute(), originalUrl: shared.href,
    origin: { ...newPoint('A'), km: 46 }, destination: newPoint('B'),
  }
  const recovered = recoverLinkCoordinates(legacy)
  assert.deepEqual(recovered.origin.coords, { lat: 40.25, lng: -8.25 })
  assert.equal(recovered.origin.km, 46)
  assert.equal(recovered.origin.id, legacy.origin.id)
  const renamed = { ...legacy, destination: newPoint('C') }
  assert.equal(recoverLinkCoordinates(renamed), renamed)
})
test('interpreta apenas um resumo com quilómetros e duração', () => {
  assert.deepEqual(travelSummary('De carro 4 h 22 min (215 km)'), { distance: 215, duration: 262 })
  assert.deepEqual(travelSummary('38,2 km · 47 min'), { distance: 38.2, duration: 47 })
  assert.deepEqual(travelSummary('4h 22m · 1 215 km'), { distance: 1215, duration: 262 })
  assert.equal(travelSummary('4 h (215 km) ou 5 h (240 km)'), undefined)
  assert.equal(travelSummary('215 km'), undefined)
})
test('mantém a partida e otimiza a ordem pela distância em linha reta ou pelo tempo por estrada', async t => {
  const points = [0, 3, -2, 1].map((lng, id) => ({ id, coords: { lat: 0, lng } }))
  assert.deepEqual(shortestPointPath(points)?.points.map(point => point.id), [0, 2, 3, 1])
  const matrix = [[0, 1, 50, null], [40, 0, 2, 20], [30, 50, 0, 3], [40, 50, null, 0]]
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    assert.deepEqual(body.locations, [[0, 0], [3, 0], [-2, 0], [1, 0]])
    if (url.endsWith('/foot-walking')) {
      assert.deepEqual(body.metrics, ['distance'])
      return Response.json({ distances: matrix })
    }
    assert.equal(url, 'https://api.heigit.org/openrouteservice/v2/matrix/driving-car')
    assert.deepEqual(body.metrics, ['duration'])
    return Response.json({ durations: matrix })
  })
  const durations = await roadCostMatrix(points.map(point => point.coords), 'teste', 'driving', 'duration')
  assert.deepEqual(await roadCostMatrix(points.map(point => point.coords), 'teste', 'walking', 'distance'), durations)
  const path = shortestPointPath(points, durations)
  assert.equal(durations[0][3], Infinity)
  assert.equal(path?.distance, 6)
  assert.deepEqual(path?.points.map(point => point.id), [0, 1, 2, 3])
  const fixed = shortestPointPath(points, durations, { start: 3, end: 0 })
  assert.equal(fixed?.distance, 82)
  assert.deepEqual(fixed?.points.map(point => point.id), [3, 1, 2, 0])
  assert.deepEqual(shortestPointPath(points.slice(0, 2), undefined, { start: 1, end: 0 })?.points.map(point => point.id), [1, 0])
  const many = Array.from({ length: 13 }, (_, id) => ({ id, coords: { lat: 0, lng: id } }))
  const approximate = shortestPointPath(many, undefined, { start: 6, end: 7 })
  assert.equal(approximate?.exact, false)
  assert.equal(approximate?.points[0].id, 6)
  assert.equal(approximate?.points.at(-1)?.id, 7)
  assert.equal(new Set(approximate?.points.map(point => point.id)).size, many.length)
  assert.equal(shortestPointPath(points.slice(0, 2), [[0, Infinity], [1, 0]]), undefined)
})
test('calcula distância, duração e traçado por estrada e invalida a estimativa após alterar o percurso', async t => {
  const route = {
    ...newRoute(), mode: 'driving' as const, tolls: true,
    origin: { ...newPoint('A', { lat: 40, lng: -8 }), km: 17, min: 20 },
    waypoints: [newPoint('B', { lat: 40.5, lng: -8 })],
    destination: newPoint('C', { lat: 41, lng: -9 }),
  }
  const request = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson')
    assert.equal(new Headers(init.headers).get('Authorization'), 'teste')
    const avoidTolls = request.mock.callCount() === 0
    assert.deepEqual(JSON.parse(String(init.body)), {
      coordinates: [[-8, 40], [-8, 40.5], [-9, 41]], units: 'm', preference: 'recommended',
      ...(avoidTolls ? { options: { avoid_features: ['tollways'] } } : {}),
    })
    return Response.json({ features: [{
      geometry: { type: 'LineString', coordinates: [[-8, 40], [-8.3, 40.4], [-9, 41]] },
      properties: {
        summary: { distance: 40000, duration: 3600 },
        segments: [{ distance: 15000, duration: 1200 }, { distance: 25000, duration: 2400 }],
      },
    }] })
  })
  const [estimate, unrestricted] = await Promise.all([
    calculateOpenRoute(route, 'teste', 'recommended'),
    calculateOpenRoute({ ...route, tolls: false }, 'teste', 'recommended'),
  ])
  assert.notEqual(estimate.fingerprint, unrestricted.fingerprint)
  assert.equal(estimate.distance, 40)
  assert.equal(estimate.duration, 60)
  assert.deepEqual(estimate.legs, [{ distance: 15, duration: 20 }, { distance: 25, duration: 40 }])
  assert.deepEqual(estimate.path[1], { lng: -8.3, lat: 40.4 })
  const saved = { ...route, openRoute: estimate, distance: 42, duration: 60 }
  assert.equal(clearStaleOpenRoute(saved), saved)
  const shortest = { ...saved, roadPreference: 'shortest' as const }
  assert.equal(currentOpenRoute(shortest), undefined)
  const refreshed = withOpenRoute(saved, estimate, { replaceMetrics: true })
  assert.equal(refreshed.distance, 40)
  assert.equal(refreshed.origin.km, 15)
  const changed = clearStaleOpenRoute({ ...saved, tolls: false })
  assert.equal(changed.openRoute, undefined)
  assert.equal(changed.distance, 42)
  assert.equal(changed.duration, undefined)
  assert.equal(changed.origin.km, 17)
  assert.equal(changed.origin.min, undefined)
  await assert.rejects(calculateOpenRoute({ ...route, destination: newPoint('C') }, 'teste'), /coordenadas/)
  assert.equal(request.mock.callCount(), 2)
})
test('repete o cálculo de carro quando o ponto do aeroporto fica longe da estrada', async t => {
  const points = parseDirections(new URL('https://www.google.com/maps/dir/Aeroporto+de+Zurique,+Suíça/Feldbergblick+Apartment,+Talweg+1,+79853+Lenzkirch,+Alemanha/@47.6625919,8.0483705,10z/data=!4m16!4m15!1m5!1m1!1s0x479075424052757d:0xc66b77d646887658!2m2!1d8.5508599!2d47.4617142!1m5!1m1!1s0x4790f38d94e1ec9b:0xf91eb330b1572b47!2m2!1d8.2311792!2d47.8734931!2m1!2b1!3e0?entry=ttu'))
  const route = {
    ...newRoute(), mode: 'driving' as const, tolls: true,
    origin: newPoint(points.origin, points.coordinates?.[0]),
    destination: newPoint(points.destination, points.coordinates?.[1]),
  }
  const coordinates = [[8.5508599, 47.4617142], [8.2311792, 47.8734931]]
  const body = { coordinates, units: 'm', options: { avoid_features: ['tollways'] } }
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)), { ...body, radiuses: [1000] })
    return Response.json({ features: [{
      geometry: { type: 'LineString', coordinates },
      properties: { summary: { distance: 72000, duration: 5400 }, segments: [{ distance: 72000, duration: 5400 }] },
    }] })
  })
  fetchMock.mock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)), body)
    return Response.json({ error: { code: 2010 } }, { status: 404 })
  })
  const estimate = await calculateOpenRoute(route, 'teste')
  assert.equal(fetchMock.mock.callCount(), 2)
  assert.equal(estimate.distance, 72)
  assert.equal(estimate.duration, 90)
})
test('constrói links universais dentro dos limites sem omitir pontos', () => {
  const link = directionsUrl('Lisboa', 'Braga', ['Santarém', 'Viseu', 'Porto'], 'driving', ['tolls'])
  assert.equal(new URL(link).searchParams.get('waypoints'), 'Santarém|Viseu|Porto')
  assert.equal(new URL(link).searchParams.get('avoid'), 'tolls')
  assert.equal(directionsUrl('A', 'B', ['C', 'D', 'E', 'F'], 'driving', []), '')
  assert.equal(directionsUrl('Á'.repeat(1000), 'B', [], 'driving', []), '')
})
test('restringe a validação aos domínios e caminhos esperados', () => {
  const invalid = [
    'javascript:alert(1)', 'http://maps.app.goo.gl/abc',
    'https://maps.app.goo.gl.example.com/abc', 'https://maps.app.goo.gl@127.0.0.1/abc',
    'https://a:password@maps.app.goo.gl/abc', 'https://maps.app.goo.gl:4000/abc',
    'https://www.google.com/url?target=https://example.com', 'https://goo.gl/abc', 'https://maps.app.goo.gl/abc/def',
  ]
  for (const input of invalid) assert.equal(googleLink(input), null, input)
  assert.ok(googleLink('https://goo.gl/maps/abc'))
  assert.ok(googleLink('https://maps.google.com/?saddr=A&daddr=B'))
})
test('segue redirecionamentos permitidos e termina antes de pedir páginas de conteúdo', async () => {
  const initial = 'https://maps.app.goo.gl/Ab1'
  const terminal = 'https://www.google.com/maps/dir/A/B/C/'
  const requests: string[] = []
  const request = (async (url: URL, options: RequestInit) => {
    requests.push(url.href)
    assert.equal(options.redirect, 'manual')
    return new Response(null, { status: 302, headers: { location: requests.length === 1 ? '/Ab2' : terminal } })
  }) as typeof fetch
  assert.equal(await resolveLink(initial, request), terminal)
  assert.deepEqual(requests, [initial, 'https://maps.app.goo.gl/Ab2'])
  const response = (async () => new Response(null, { status: 302, headers: { location: 'https://example.invalid/maps' } })) as typeof fetch
  await assert.rejects(resolveLink(initial, response), /não pertence/)
})
test('os totais, a ordenação de etapas e a duplicação conservam a informação própria', () => {
  const tripId = createEntity().id
  const a = { ...newRoute(), name: 'Régua', position: 2, tripId, status: 'Planeado' as const, distance: 185, duration: 125 }
  const b = { ...newRoute(), position: 1, tripId, status: 'Realizado' as const, distance: 120, duration: 60 }
  const c = { ...newRoute(), status: 'Por planear' as const, distance: 25 }
  assert.deepEqual(totals([a, b, c]), { planned: 305, completed: 120, time: 185 })
  assert.deepEqual(tripRoutes([a, b, c], tripId).map(route => route.id), [b.id, a.id])
  assert.equal(normalize(a.name), 'regua')
  assert.equal(km(undefined), '—')
  const duplicate = duplicateRoute(a)
  assert.notEqual(duplicate.id, a.id)
  assert.notEqual(duplicate.origin.id, a.origin.id)
  assert.equal(duplicate.distance, a.distance)
})
test('alterações recebidas e conflitos mantêm edições pendentes', () => {
  const state: State = {}
  const route = { ...newRoute(), name: 'Trajeto do teste' }
  const key = entryKey('routes', route.id)
  saveChanges(state, [{ kind: 'routes', value: route }], true)
  const mutation = state[key].mutation!
  const favorite = { ...route, favorite: true }
  saveChanges(state, [{ kind: 'routes', value: favorite }], true)
  receiveCloud(state, 'routes', { id: route.id, mutation, revision: 1, payload: route }, mutation, true)
  assert.equal(state[key].revision, 1)
  assert.equal(state[key].value.favorite, true)
  assert.equal(state[key].conflict, undefined)
  const remote = { id: route.id, mutation: crypto.randomUUID(), revision: 2, payload: { ...route, name: 'Versão de outro dispositivo' } }
  receiveCloud(state, 'routes', remote)
  assert.deepEqual(state[key].conflict, remote)
  receiveCloud(state, 'routes', { ...remote, revision: 3, mutation: state[key].mutation!, payload: state[key].value as RecordValue })
  assert.equal(state[key].revision, 3)
  assert.equal(state[key].mutation, undefined)
})
test('valida e restaura cópias e bloqueia entradas ambíguas no CSV', async () => {
  const route = { ...newRoute(), name: 'Rota', cover: '', km: 25 }
  const data = { app: 'Rotas NL', version: 1, library: { routes: [route], trips: [], categories: [], user_settings: [] } }
  const file = (value: unknown) => new File([JSON.stringify(value)], 'rotas.json')
  const plain = await readBackup(file(data))
  assert.equal(plain.library.routes[0].id, route.id)
  assert.equal(plain.openrouteserviceKey, undefined)
  const withKey = await readBackup(file({ ...data, openrouteserviceKey: 'backup-test-key' }))
  assert.equal(withKey.openrouteserviceKey, 'backup-test-key')
  assert.equal(Object.hasOwn(withKey.library, 'openrouteserviceKey'), false)
  await assert.rejects(readBackup(file({ ...data, openrouteserviceKey: 'bad key' })), /chave.*inválida/)
  data.library.routes.push(route)
  await assert.rejects(readBackup(file(data)), /repetidos/)
  assert.equal(csvCell('=1+1'), '"\'=1+1"')
  assert.equal(csvCell('A; "B"'), '"A; ""B"""')
})
test('exporta nomes escapados e coordenadas próprias em GPX e KML', () => {
  const route = { ...newRoute(), name: 'A & B', tracks: [[{ lat: 40, lng: -8 }, { lat: 39, lng: -9 }]] }
  assert.match(exportRoute(route, 'gpx'), /<name>A &amp; B<\/name>/)
  assert.match(exportRoute(route, 'gpx'), /lat="40" lon="-8"/)
  assert.match(exportRoute(route, 'kml'), /-8,40 -9,39/)
})
