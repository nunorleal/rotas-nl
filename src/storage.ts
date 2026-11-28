import { blankLibrary, kinds, type Entity, type Kind, type Library } from './model.ts'

export type RecordValue = Entity & Record<string, unknown>
export type CloudRow = { id: string; revision: number; mutation: string; payload: RecordValue }
export type Entry = { kind: Kind; value: RecordValue; revision: number; mutation?: string; conflict?: CloudRow }
export type Change = { kind: Kind; value: Entity }
export type State = Record<string, Entry>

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

export function saveChanges(state: State, changes: Change[], sync: boolean) {
  const stamp = new Date().toISOString()
  for (const { kind, value } of changes) {
    const key = entryKey(kind, value.id)
    state[key] = {
      kind, value: { ...value, updatedAt: stamp } as RecordValue,
      revision: state[key]?.revision ?? 0,
      mutation: sync ? crypto.randomUUID() : undefined,
      conflict: state[key]?.conflict,
    }
  }
}

export function receiveCloud(state: State, kind: Kind, row: CloudRow, sentMutation?: string, accepted = false) {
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
    library[kind] = Object.values(state).filter(entry => entry.kind === kind).map(entry => entry.value) as never
  }
  return library
}
