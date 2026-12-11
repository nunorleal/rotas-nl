import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { cloudTables, currentOpenRoute, defaultCategories, duplicateRoute, kinds, normalize, recoverLinkCoordinates, withOpenRoute, type OpenRouteEstimate, type PointFolder, type Route, type SavedPoint } from './model.ts'
import { type Change, type CloudRow, type RecoverableKind, type State, cloudPayload, cloudTable, deleteItem, entryKey, libraryFrom, readState, receiveCloud, recoverItem, saveChanges, updateState } from './storage.ts'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const cloud = url && key ? createClient(url, key) : null

export function useLibrary(account?: string, authenticated = false) {
  const scope = account ?? 'local'
  const [state, setState] = useState<State>({})
  const [status, setStatus] = useState('A carregar…')
  const [ready, setReady] = useState(false)
  const channel = useRef<BroadcastChannel | null>(null)
  const running = useRef(false)
  const repeat = useRef(false)
  const mounted = useRef(false)
  const update = useCallback(async (edit: (data: State) => void) => {
    const next = await updateState(scope, edit)
    if (mounted.current) setState(next)
    channel.current?.postMessage('updated')
  }, [scope])

  const sync = useCallback(async () => {
    const client = cloud
    if (!client || !account || !authenticated || !navigator.onLine) return
    if (running.current) { repeat.current = true; return }
    running.current = true
    const synchronize = async () => {
      setStatus('A sincronizar…')
      do {
        repeat.current = false
        const latest = await readState(scope)
        for (const kind of kinds) {
          for (const entry of Object.values(latest).filter(entry => entry.kind === kind && entry.mutation && !entry.conflict)) {
            if (!mounted.current) return
            const { data, error } = await client.rpc('apply_library_change', {
              p_kind: cloudTable(entry.kind), p_id: entry.value.id, p_base: entry.revision,
              p_mutation: entry.mutation, p_payload: cloudPayload(entry), p_owner: account,
            })
            if (error || !data?.row) throw new Error('Falha de sincronização.')
            await update(state => receiveCloud(state, cloudTable(entry.kind), data.row as CloudRow, entry.mutation, data.ok))
          }
        }
        const remote: { kind: typeof kinds[number]; rows: CloudRow[] }[] = []
        for (const kind of cloudTables) {
          let cursor = ''
          while (mounted.current) {
            const query = client.from(kind).select('id,revision,mutation,payload').eq('user_id', account).order('id').limit(25)
            const { data, error } = await (cursor ? query.gt('id', cursor) : query)
            if (error) throw error
            const rows = data as CloudRow[]
            remote.push({ kind, rows })
            if (rows.length < 25) break
            cursor = rows.at(-1)!.id
          }
        }
        if (!mounted.current) return
        await update(state => {
          for (const { kind, rows } of remote) for (const row of rows) receiveCloud(state, kind, row)
        })
      } while (repeat.current && mounted.current)
      if (mounted.current) setStatus('Sincronizado')
    }
    try {
      if (navigator.locks) {
        await navigator.locks.request('rotas-nl-sync-' + scope, async () => {
          if (mounted.current && navigator.onLine) await synchronize()
        })
      } else await synchronize()
    } catch {
      if (mounted.current) setStatus('Sincronização pendente')
    } finally {
      running.current = false
    }
  }, [account, authenticated, scope, update])

  useEffect(() => {
    mounted.current = true
    const refresh = () => {
      void readState(scope).then(value => {
        if (mounted.current) { setState(value); setReady(true) }
      }).catch(() => { if (mounted.current) setStatus('Armazenamento indisponível') })
    }
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('rotas-nl-' + scope)
      channel.current.onmessage = refresh
    }
    refresh()
    setStatus(account ? authenticated ? 'Sincronização pendente' : 'Sessão necessária para sincronizar' : 'Guardado neste dispositivo')
    void sync()
    const online = () => { void sync() }
    const offline = () => setStatus('Offline · dados no dispositivo')
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    let subscription = account && authenticated && cloud ? cloud.channel('library-' + account) : null
    if (subscription) {
      for (const table of cloudTables) subscription = subscription.on('postgres_changes', {
        event: '*', schema: 'public', table, filter: 'user_id=eq.' + account,
      }, online)
      subscription.subscribe(status => { if (status === 'SUBSCRIBED') online() })
    }
    const interval = account && authenticated ? window.setInterval(() => {
      if (!document.hidden) online()
    }, 45000) : undefined
    window.addEventListener('focus', online)
    if (!navigator.onLine) offline()
    return () => {
      mounted.current = false
      if (subscription) void cloud?.removeChannel(subscription)
      channel.current?.close()
      channel.current = null
      window.clearInterval(interval)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      window.removeEventListener('focus', online)
    }
  }, [account, authenticated, scope, sync])

  const save = async (...changes: Change[]) => {
    await update(state => saveChanges(state, changes, !!account))
    void sync()
  }
  const saveChecked = async (change: Change, expected?: string) => {
    await update(state => {
      const previous = state[entryKey(change.kind, change.value.id)]?.value ??
        (change.kind === 'categories' ? defaultCategories.find(item => item.id === change.value.id) : undefined)
      if (expected !== undefined && (previous?.updatedAt !== expected || previous?.deleted)) {
        throw new Error('Este registo mudou enquanto estava aberto. Reabre-o para editar a versão atual.')
      }
      saveChanges(state, [change], !!account)
    })
    void sync()
  }
  const patchRoute = async (id: string, patch: Partial<Route>) => {
    await update(state => {
      const entry = state[entryKey('routes', id)]
      if (!entry || entry.value.deleted) return
      saveChanges(state, [{ kind: 'routes', value: { ...entry.value, ...patch } }], !!account)
    })
    void sync()
  }
  const addRouteToTrip = async (id: string, tripId: string, previousTripId: string) => {
    await update(state => {
      const trip = state[entryKey('trips', tripId)]?.value
      const entry = state[entryKey('routes', id)]?.value
      if (!trip || trip.deleted || !entry || entry.deleted) throw new Error('A viagem ou o trajeto já não está disponível.')
      const route = entry as unknown as Route
      if (route.tripId === tripId) return
      if (route.tripId !== previousTripId) throw new Error('A viagem deste trajeto mudou. Volta a escolher o trajeto.')
      let position = Date.now()
      for (const { kind, value } of Object.values(state)) {
        if (kind === 'routes' && !value.deleted && value.tripId === tripId && typeof value.position === 'number') {
          position = Math.max(position, value.position + 1)
        }
      }
      const source = route.tripId
        ? { ...duplicateRoute(route), name: route.name, status: route.status, completed: route.completed }
        : route
      const value: Route = { ...source, tripId, stage: '', position }
      saveChanges(state, [{ kind: 'routes', value }], !!account)
    })
    void sync()
  }
  const saveRoadEstimate = async (id: string, estimate: OpenRouteEstimate) => {
    let saved = false
    await update(state => {
      const entry = state[entryKey('routes', id)]
      if (!entry || entry.value.deleted) return
      const route = recoverLinkCoordinates(entry.value as unknown as Route)
      if (currentOpenRoute(route)) return
      const value = withOpenRoute(route, estimate)
      if (value === route) return
      saveChanges(state, [{ kind: 'routes', value }], !!account)
      saved = true
    })
    if (saved) void sync()
  }
  const addMapToTrip = async (tripId: string, routes: Route[], visits: SavedPoint[]) => {
    let count = 0
    await update(state => {
      const trip = state[entryKey('trips', tripId)]?.value
      if (!trip || trip.deleted) throw new Error('Esta viagem já não está disponível.')
      const library = libraryFrom(state)
      const routeKey = (route: Route) => JSON.stringify([route.name, route.tracks])
      const pointKey = (point: SavedPoint) => JSON.stringify([point.name, point.coords.lat, point.coords.lng])
      const stages = library.routes.filter(route => !route.deleted && route.tripId === tripId)
      const routeKeys = new Set(stages.map(routeKey))
      const pointKeys = new Set(library.saved_points.filter(point => !point.deleted && point.tripIds?.includes(tripId)).map(pointKey))
      const changes: Change[] = []
      let position = stages.reduce((last, route) => Math.max(last, route.position), Date.now())
      for (const route of routes) {
        const key = routeKey(route)
        if (routeKeys.has(key)) continue
        routeKeys.add(key)
        const value: Route = { ...route, tripId, position: ++position }
        changes.push({ kind: 'routes', value })
      }
      for (const point of visits) {
        const key = pointKey(point)
        if (pointKeys.has(key)) continue
        pointKeys.add(key)
        const value: SavedPoint = { ...point, tripIds: [tripId] }
        changes.push({ kind: 'saved_points', value })
      }
      count = changes.length
      saveChanges(state, changes, !!account)
    })
    if (count) void sync()
    return count
  }
  const setVisitPoints = async (tripId: string, pointIds: string[], include: boolean) => {
    await update(state => {
      const trip = state[entryKey('trips', tripId)]?.value
      if (!trip || trip.deleted) throw new Error('Esta viagem já não está disponível.')
      const changes: Change[] = []
      for (const id of new Set(pointIds)) {
        const point = state[entryKey('saved_points', id)]?.value as SavedPoint | undefined
        if (!point || point.deleted) throw new Error('Um dos pontos já não está disponível.')
        const ids = point.tripIds ?? []
        if (ids.includes(tripId) === include) continue
        const tripIds = include ? [...ids, tripId] : ids.filter(id => id !== tripId)
        const value: SavedPoint = { ...point, tripIds }
        changes.push({ kind: 'saved_points', value })
      }
      saveChanges(state, changes, !!account)
    })
    void sync()
  }
  const removeItem = async (kind: RecoverableKind, id: string) => {
    await update(state => deleteItem(state, kind, id, !!account))
    void sync()
  }
  const setArchived = async (kind: 'routes' | 'trips' | 'saved_points', id: string, archived: boolean) => {
    await update(state => {
      const current = state[entryKey(kind, id)]?.value
      if (!current || current.deleted) throw new Error('Este elemento já não está disponível.')
      const value = { ...current, archived }
      saveChanges(state, [{ kind, value }], !!account)
    })
    void sync()
  }
  const setPointFavorite = async (id: string, favorite: boolean) => {
    await update(state => {
      const current = state[entryKey('saved_points', id)]?.value
      if (!current || current.deleted) throw new Error('Este ponto já não está disponível.')
      const value = { ...current, favorite }
      saveChanges(state, [{ kind: 'saved_points', value }], !!account)
    })
    void sync()
  }
  const savePointFolder = async (folder: PointFolder, expected?: string) => {
    await update(state => {
      const current = state[entryKey('point_folders', folder.id)]?.value
      if (expected !== undefined && (current?.updatedAt !== expected || current.deleted)) {
        throw new Error('Esta pasta mudou enquanto estava aberta. Reabre-a para editar a versão atual.')
      }
      if (libraryFrom(state).point_folders.some(item => !item.deleted && item.id !== folder.id &&
        normalize(item.name) === normalize(folder.name))) {
        throw new Error('Já existe uma pasta com esse nome.')
      }
      saveChanges(state, [{ kind: 'point_folders', value: folder }], !!account)
    })
    void sync()
  }
  const movePoints = async (ids: string[], folderId?: string) => {
    await update(state => {
      if (folderId) {
        const folder = state[entryKey('point_folders', folderId)]?.value
        if (!folder || folder.deleted) throw new Error('Esta pasta já não está disponível.')
      }
      const changes = ids.flatMap(id => {
        const point = state[entryKey('saved_points', id)]?.value as SavedPoint | undefined
        if (!point || point.deleted) throw new Error('Um dos pontos já não está disponível.')
        const { folderId: previous, ...rest } = point
        return previous === folderId ? [] : [{ kind: 'saved_points' as const, value: folderId ? { ...rest, folderId } : rest }]
      })
      saveChanges(state, changes, !!account)
    })
    void sync()
  }
  const restoreItem = async (kind: RecoverableKind, id: string) => {
    await update(state => recoverItem(state, kind, id, !!account))
    void sync()
  }
  const resolve = async (kind: Change['kind'], id: string, keepLocal: boolean) => {
    await update(state => {
      const key = entryKey(kind, id)
      const entry = state[key]
      if (!entry?.conflict) return
      const { revision, payload } = entry.conflict
      state[key] = keepLocal
        ? { ...entry, revision, mutation: crypto.randomUUID(), conflict: undefined }
        : { kind, revision, value: payload }
    })
    void sync()
  }
  const importDevice = async () => {
    const local = await readState('local')
    let count = 0
    await update(data => {
      const changes = Object.values(local).filter(entry => !entry.value.deleted && !data[entryKey(entry.kind, entry.value.id)])
      count = changes.length
      saveChanges(data, changes, !!account)
    })
    void sync()
    return count
  }
  return {
    ready, library: libraryFrom(state), save, saveChecked, patchRoute, saveRoadEstimate, addRouteToTrip, addMapToTrip, setVisitPoints, removeItem, restoreItem, setArchived, setPointFavorite, savePointFolder, movePoints,
    touchRoute: (id: string) => patchRoute(id, { lastOpened: new Date().toISOString() }), resolve, sync, importDevice, status,
    conflicts: Object.values(state).filter(entry => entry.conflict),
    pending: Object.values(state).filter(entry => entry.mutation && !entry.conflict).length,
  }
}
