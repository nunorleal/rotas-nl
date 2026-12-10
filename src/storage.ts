import { blankLibrary, defaultCategories, defaultSettings, kinds, type Entity, type Kind, type Library } from './model.ts'

export type RecordValue = Entity & Record<string, unknown>
export type CloudRow = { id: string; revision: number; mutation: string; payload: RecordValue }
export type Entry = { kind: Kind; value: RecordValue; revision: number; mutation?: string; conflict?: CloudRow }
export type Change = { kind: Kind; value: Entity }
export type State = Record<string, Entry>
export type RecoverableKind = Exclude<Kind, 'user_settings'>

let database: Promise<IDBDatabase> | undefined
function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('rotas-nl', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('libraries')
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); database = undefined }
      resolve(request.result)
    }
    request.onerror = () => { database = undefined; reject(request.error) }
  })
  return database
}

export async function readState(account: string): Promise<State> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const request = db.transaction('libraries').objectStore('libraries').get(account)
    request.onsuccess = () => resolve(request.result ?? {})
    request.onerror = () => reject(request.error)
  })
}

export async function updateState(account: string, edit: (state: State) => void): Promise<State> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('libraries', 'readwrite')
    const store = transaction.objectStore('libraries')
    const request = store.get(account)
    let updated: State = {}
    transaction.oncomplete = () => resolve(updated)
    transaction.onabort = () => reject(transaction.error ?? new Error('A alteração não foi guardada.'))
    request.onsuccess = () => {
      updated = request.result ?? {}
      try {
        edit(updated)
        store.put(updated, account)
      } catch (error) {
        reject(error)
        transaction.abort()
      }
    }
  })
}

export const entryKey = (kind: Kind, id: string) => kind + '/' + id

// Each point and folder has its own cloud record and revision. Older clients see a
// settings-shaped record and continue using only the default settings ID.
export const cloudTable = (kind: Kind) => kind === 'saved_points' || kind === 'point_folders' ? 'user_settings' : kind
export function cloudPayload({ kind, value }: Entry): RecordValue {
  if (kind !== 'saved_points' && kind !== 'point_folders') return value
  const { theme, layout, mapsEnabled } = defaultSettings
  return { ...value, theme, layout, mapsEnabled, recordType: kind === 'saved_points' ? 'saved_point' : 'point_folder' }
}

export function saveChanges(state: State, changes: Change[], sync: boolean) {
  const stamp = new Date().toISOString()
  for (const { kind, value } of changes) {
    const key = entryKey(kind, value.id)
    const record: RecordValue = { ...value, updatedAt: stamp }
    if (kind === 'routes') {
      if (record.tripId) delete record.removedTrip
      if (record.categoryId) delete record.removedCategory
    }
    state[key] = {
      kind, value: record,
      revision: state[key]?.revision ?? 0,
      mutation: sync ? crypto.randomUUID() : undefined,
      conflict: state[key]?.conflict,
    }
  }
}

export function deleteItem(state: State, kind: RecoverableKind, id: string, sync: boolean) {
  const current = state[entryKey(kind, id)]?.value ??
    (kind === 'categories' ? defaultCategories.find(category => category.id === id) : undefined)
  if (!current || current.deleted) throw new Error('O registo já não está disponível.')
  const deleted: RecordValue = { ...current, deleted: true }
  const changes: Change[] = [{ kind, value: deleted }]
  if (kind === 'trips' || kind === 'categories') {
    const association = kind === 'trips' ? 'tripId' : 'categoryId'
    for (const entry of Object.values(state)) {
      const route = entry.value
      if (entry.kind !== 'routes' || route.deleted || route[association] !== id) continue
      const patch = kind === 'trips'
        ? { tripId: '', stage: '', removedTrip: { id, stage: route.stage } }
        : { categoryId: '', removedCategory: id }
      changes.push({ kind: 'routes', value: { ...route, ...patch } })
    }
  }
  saveChanges(state, changes, sync)
}

export function recoverItem(state: State, kind: RecoverableKind, id: string, sync: boolean) {
  const current = state[entryKey(kind, id)]?.value
  if (!current?.deleted) throw new Error('O registo já está ativo ou deixou de estar disponível.')
  const restored: RecordValue = { ...current, deleted: false }
  const changes: Change[] = [{ kind, value: restored }]
  if (kind === 'routes') {
    const trip = typeof restored.tripId === 'string' && state[entryKey('trips', restored.tripId)]?.value
    if (restored.tripId && (!trip || trip.deleted)) {
      Object.assign(restored, { tripId: '', stage: '', removedTrip: { id: restored.tripId, stage: restored.stage } })
    }
    const category = typeof restored.categoryId === 'string' &&
      (state[entryKey('categories', restored.categoryId)]?.value ?? defaultCategories.find(item => item.id === restored.categoryId))
    if (restored.categoryId && (!category || category.deleted)) {
      Object.assign(restored, { categoryId: '', removedCategory: restored.categoryId })
    }
  } else if (kind === 'trips' || kind === 'categories') {
    for (const entry of Object.values(state)) {
      if (entry.kind !== 'routes') continue
      const route = entry.value
      if (kind === 'trips' && !route.tripId && route.removedTrip && typeof route.removedTrip === 'object' &&
        'id' in route.removedTrip && route.removedTrip.id === id) {
        const stage = 'stage' in route.removedTrip && typeof route.removedTrip.stage === 'string' ? route.removedTrip.stage : ''
        const value: RecordValue = { ...route, tripId: id, stage }
        changes.push({ kind: 'routes', value })
      }
      if (kind === 'categories' && !route.categoryId && route.removedCategory === id) {
        const value: RecordValue = { ...route, categoryId: id }
        changes.push({ kind: 'routes', value })
      }
    }
  }
  saveChanges(state, changes, sync)
}

export function receiveCloud(state: State, kind: Kind, row: CloudRow, sentMutation?: string, accepted = false) {
  if (kind === 'user_settings' && (row.payload.recordType === 'saved_point' || row.payload.recordType === 'point_folder')) {
    kind = row.payload.recordType === 'saved_point' ? 'saved_points' : 'point_folders'
    const { theme: _theme, layout: _layout, mapsEnabled: _mapsEnabled, recordType: _type, ...payload } = row.payload
    row = { ...row, payload }
  }
  const key = entryKey(kind, row.id)
  const local = state[key]
  if (!local?.mutation || local.mutation === row.mutation) {
    if (!local || row.revision >= local.revision) {
      state[key] = { kind, revision: row.revision, value: row.payload }
    }
  } else if (accepted && sentMutation && row.mutation === sentMutation && row.revision > local.revision) {
    state[key] = { ...local, revision: row.revision, conflict: undefined }
  } else if (row.revision > local.revision) {
    state[key] = { ...local, conflict: row }
  }
}

export function libraryFrom(state: State): Library {
  const library = blankLibrary()
  for (const kind of kinds) {
    library[kind] = Object.values(state).filter(entry => entry.kind === kind &&
      entry.value.recordType !== 'saved_point' && entry.value.recordType !== 'point_folder')
      .map(entry => entry.value) as never
  }
  return library
}
