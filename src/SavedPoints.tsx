import { useMemo, useState, type FormEvent } from 'react'
import { ExternalLink, FileUp, FolderInput, FolderPlus, MapPin, Navigation, Pencil, Plus, Route as RouteIcon, Search, Trash2 } from 'lucide-react'
import { pointUrl } from './links.ts'
import { MapPanel } from './MapPanel.tsx'
import { coordinates, createEntity, formatDate, normalize, visitColors, type PointFolder, type Route, type SavedPoint } from './model.ts'
import { importSavedPoints } from './transfer.ts'
import { ActionMenu, ArchiveAction, ArchiveToggle, Empty, Field, Modal, PageTitle } from './ui.tsx'

type PointDraft = Pick<SavedPoint, 'name' | 'coords'>
const noRoutes: Route[] = []
const coordinateText = ({ coords }: PointDraft) => `${coords.lat}, ${coords.lng}`
export const savedPointName = (point: PointDraft) => point.name || coordinateText(point)
const wazeUrl = (point: PointDraft) => 'https://waze.com/ul?' + new URLSearchParams({
  ll: coordinateText(point).replace(' ', ''), navigate: 'yes',
})

export type PointDialog = { kind: 'paste' } | { kind: 'edit'; point: SavedPoint } | { kind: 'review'; points: PointDraft[] }
const pageSize = 30

export const visitMarker = (point: SavedPoint, open: () => void) => ({
  id: point.id, coords: point.coords, label: savedPointName(point), color: visitColors[point.color ?? 'Laranja'], open,
})

export function PointNavigation({ point }: { point: SavedPoint }) {
  return <>
    <a className="button secondary small" href={pointUrl(coordinateText(point))} target="_blank" rel="noopener noreferrer">
      <ExternalLink size={16} /> Google Maps
    </a>
    <a className="button secondary small" href={wazeUrl(point)} target="_blank" rel="noopener noreferrer">
      <Navigation size={16} /> Waze
    </a>
  </>
}

export function PointEditor({ dialog, mapsEnabled, close, save }: {
  dialog: PointDialog; mapsEnabled: boolean; close: () => void
  save: (points: SavedPoint[], expected?: string) => Promise<void>
}) {
  const [text, setText] = useState(dialog.kind === 'edit' ? coordinateText(dialog.point) : '')
  const [name, setName] = useState(dialog.kind === 'edit' ? dialog.point.name : '')
  const [color, setColor] = useState(dialog.kind === 'edit' ? dialog.point.color ?? 'Laranja' : 'Laranja')
  const [drafts, setDrafts] = useState(dialog.kind === 'review' ? dialog.points : undefined)
  const [offset, setOffset] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const editing = dialog.kind === 'edit'
  const markers = useMemo(() => drafts?.map(point => ({ coords: point.coords, label: savedPointName(point) })), [drafts])
  const dismiss = () => { if (!busy) close() }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setError('')
    try {
      if (!drafts) {
        const points = text.split(/\r?\n/).flatMap((line, index) => {
          if (!line.trim()) return []
          const separator = line.indexOf('|')
          const label = separator === -1 ? '' : line.slice(0, separator).trim()
          const value = separator === -1 ? line : line.slice(separator + 1)
          const coords = coordinates(value)
          if (!coords) throw new Error(`Revê as coordenadas na linha ${index + 1}. Usa o formato latitude, longitude.`)
          if (label.length > 180) throw new Error(`O nome na linha ${index + 1} excede 180 caracteres.`)
          return [{ name: label, coords }]
        })
        if (!points.length) throw new Error('Introduz pelo menos um par de coordenadas.')
        if (dialog.kind === 'edit') {
          if (points.length !== 1) throw new Error('Introduz um único par de coordenadas.')
          setBusy(true)
          await save([{ ...dialog.point, name: name.trim(), color, coords: points[0].coords }], dialog.point.updatedAt)
          close()
        } else setDrafts(points)
        return
      }
      setBusy(true)
      await save(drafts.map(point => ({ ...createEntity(), ...point, name: point.name.trim() })))
      close()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível guardar os pontos.')
    } finally { setBusy(false) }
  }

  return <Modal title={dialog.kind === 'edit' ? savedPointName(dialog.point) : drafts ? 'Confirmar pontos' : 'Adicionar coordenadas'}
    subtitle={editing ? 'Editar ponto' : undefined} close={dismiss} wide>
    <form className="form-shell" onSubmit={submit}>
      <div className="modal-body"><fieldset className="form-grid" disabled={busy}>
        {dialog.kind === 'edit' && <nav className="actions full" aria-label="Abrir ponto">
          <PointNavigation point={dialog.point} />
        </nav>}
        {editing && <Field label="Nome (opcional)" wide><input value={name} onChange={event => setName(event.target.value)} maxLength={180} /></Field>}
        {editing && <fieldset className="full visit-colors">
          <legend>Cor do marcador</legend>
          {Object.entries(visitColors).map(([label, hex]) => <label key={label} title={label}>
            <input type="radio" name="visit-color" value={label} checked={color === label}
              onChange={() => setColor(label as keyof typeof visitColors)} />
            <span style={{ backgroundColor: hex }} aria-hidden="true" />{label}
          </label>)}
        </fieldset>}
        {!drafts && <Field label="Coordenadas" wide hint={editing ? 'Latitude, longitude' : 'Um ponto por linha. Podes usar «Nome | latitude, longitude».'}>
          {editing ? <input value={text} onChange={event => setText(event.target.value)} required />
            : <textarea value={text} onChange={event => setText(event.target.value)} placeholder="Aeroporto de Zurique | 47.4617142, 8.5508599" rows={5} required />}
        </Field>}
        {drafts && <div className="full point-review">
          <MapPanel routes={noRoutes} markers={markers} enabled={mapsEnabled} fullscreen={false} />
          <p role="status">{drafts.length === 1 ? '1 ponto' : `${drafts.length} pontos`}</p>
          <div className="point-review-list">
            {drafts.slice(offset, offset + pageSize).map((point, index) => <Field label={coordinateText(point)} key={offset + index}>
              <input aria-label={`Nome do ponto ${offset + index + 1} (${coordinateText(point)})`} placeholder="Nome (opcional)"
                maxLength={180} value={point.name} onChange={event => {
                  const value = event.target.value
                  setDrafts(current => current?.map((draft, i) => i === offset + index ? { ...draft, name: value } : draft))
                }} />
            </Field>)}
          </div>
          {drafts.length > pageSize && <div className="actions">
            <button type="button" className="button secondary small" disabled={!offset} onClick={() => setOffset(offset - pageSize)}>Anteriores</button>
            <span>{offset + 1}–{Math.min(offset + pageSize, drafts.length)} de {drafts.length}</span>
            <button type="button" className="button secondary small" disabled={offset + pageSize >= drafts.length} onClick={() => setOffset(offset + pageSize)}>Seguintes</button>
          </div>}
        </div>}
      </fieldset></div>
      <div className="modal-foot">
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="button secondary" onClick={dismiss} disabled={busy}>Cancelar</button>
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? 'A guardar…' : editing ? 'Guardar ponto' : drafts ? 'Guardar pontos' : 'Pré-visualizar'}
        </button>
      </div>
    </form>
  </Modal>
}

type FolderDialog = { kind: 'folder'; folder?: PointFolder } | { kind: 'move'; points: SavedPoint[] }
const withoutFolder = 'sem-pasta'

function PointFolderEditor({ dialog, folders, close, saveFolder, movePoints }: {
  dialog: FolderDialog; folders: PointFolder[]; close: () => void
  saveFolder: (folder: PointFolder, expected?: string) => Promise<void>
  movePoints: (ids: string[], folderId?: string) => Promise<void>
}) {
  const [name, setName] = useState(dialog.kind === 'folder' ? dialog.folder?.name ?? '' : '')
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dismiss = () => { if (!busy) close() }
  const moving = dialog.kind === 'move'
  return <Modal title={moving ? 'Mover para pasta' : dialog.folder ? 'Renomear pasta' : 'Nova pasta'} close={dismiss}>
    <form className="form-shell" onSubmit={async event => {
      event.preventDefault()
      if (busy) return
      setBusy(true)
      setError('')
      try {
        if (moving) await movePoints(dialog.points.map(point => point.id), target === withoutFolder ? undefined : target)
        else await saveFolder({ ...(dialog.folder ?? createEntity()), name: name.trim() }, dialog.folder?.updatedAt)
        close()
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Não foi possível guardar a alteração.')
        setBusy(false)
      }
    }}>
      <div className="modal-body">
        {moving ? <Field label="Pasta" hint={dialog.points.length === 1 ? savedPointName(dialog.points[0]) : `${dialog.points.length} pontos`}>
          <select value={target} onChange={event => setTarget(event.target.value)} required disabled={busy}>
            <option value="" disabled>Escolhe uma pasta</option>
            <option value={withoutFolder}>Sem pasta</option>
            {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </select>
        </Field> : <Field label="Nome da pasta"><input value={name} onChange={event => setName(event.target.value)}
          required maxLength={180} disabled={busy} /></Field>}
      </div>
      <div className="modal-foot">
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="button secondary" onClick={dismiss} disabled={busy}>Cancelar</button>
        <button type="submit" className="button primary" disabled={busy || (moving ? !target : !name.trim())}>
          {moving ? 'Mover' : 'Guardar pasta'}
        </button>
      </div>
    </form>
  </Modal>
}

export function SavedPoints({ points: allPoints, folders, mapsEnabled, save, remove, archive, createRoute,
  saveFolder, removeFolder, movePoints }: {
  points: SavedPoint[]; folders: PointFolder[]; mapsEnabled: boolean
  save: (points: SavedPoint[], expected?: string) => Promise<void>
  remove: (point: SavedPoint) => void; archive: (point: SavedPoint) => void; createRoute: (points: SavedPoint[]) => void
  saveFolder: (folder: PointFolder, expected?: string) => Promise<void>
  removeFolder: (folder: PointFolder) => void
  movePoints: (ids: string[], folderId?: string) => Promise<void>
}) {
  const [dialog, setDialog] = useState<PointDialog>()
  const [folderDialog, setFolderDialog] = useState<FolderDialog>()
  const [selection, setSelection] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [fileBusy, setFileBusy] = useState(false)
  const [error, setError] = useState('')
  const [showArchive, setShowArchive] = useState(false)
  const [folderFilter, setFolderFilter] = useState('')
  const [sort, setSort] = useState('name')
  const orderedFolders = [...folders].sort((a, b) => a.name.localeCompare(b.name, 'pt'))
  const foldersById = useMemo(() => new Map(folders.map(folder => [folder.id, folder])), [folders])
  const currentFolder = foldersById.get(folderFilter)
  const activeFilter = currentFolder?.id ?? (folderFilter ? withoutFolder : '')
  const points = useMemo(() => allPoints.filter(point => {
    if (!!point.archived !== showArchive) return false
    const folder = foldersById.get(point.folderId ?? '')
    return !activeFilter || (folder?.id ?? withoutFolder) === activeFilter
  }), [allPoints, foldersById, activeFilter, showArchive])
  const byId = new Map(points.map(point => [point.id, point]))
  const selected = selection.flatMap(id => {
    const point = byId.get(id)
    return point ? [point] : []
  })
  const orderById = new Map(selected.map((point, index) => [point.id, index + 1]))
  const markers = useMemo(() => points.map(point => visitMarker(point, () => setDialog({ kind: 'edit', point }))), [points])
  const query = normalize(search)
  const shown = points.filter(point => normalize(savedPointName(point)).includes(query) ||
    coordinateText(point).includes(search.trim()))
    .sort((a, b) => {
      const byName = savedPointName(a).localeCompare(savedPointName(b), 'pt')
      if (sort === 'name') return byName
      const byDate = Date.parse(a.createdAt) - Date.parse(b.createdAt)
      return (sort === 'recent' ? -byDate : byDate) || byName
    })
  return <>
    <PageTitle title="Pontos" actions={<>
      {(showArchive || allPoints.some(point => point.archived)) && <ArchiveToggle showing={showArchive} toggle={() => {
        setShowArchive(!showArchive)
        setSelection([])
      }} />}
      <button type="button" className="button secondary" onClick={() => setFolderDialog({ kind: 'folder' })}>
        <FolderPlus size={17} /> Nova pasta
      </button>
      <label className="button secondary upload"><FileUp size={17} />{fileBusy ? 'A ler ficheiro…' : 'Importar KML/KMZ'}
        <input type="file" accept=".kml,.kmz" disabled={fileBusy} onChange={async event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (!file) return
          setFileBusy(true)
          setError('')
          try { setDialog({ kind: 'review', points: await importSavedPoints(file) }) }
          catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível ler o ficheiro.') }
          finally { setFileBusy(false) }
        }} />
      </label>
      <button type="button" className="button primary" disabled={fileBusy} onClick={() => { setError(''); setDialog({ kind: 'paste' }) }}>
        <Plus size={18} /> Adicionar pontos
      </button>
    </>} />
    {error && <p className="error" role="alert">{error}</p>}
    <div className="panel library-toolbar">
      <div className="filters point-filters">
        <select aria-label="Filtrar por pasta" value={activeFilter} onChange={event => {
          setFolderFilter(event.target.value)
          setSelection([])
        }}>
          <option value="">Todas as pastas</option>
          <option value={withoutFolder}>Sem pasta</option>
          {orderedFolders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
        </select>
        <select aria-label="Ordenar pontos" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="name">Nome (A–Z)</option>
          <option value="recent">Mais recentes</option>
          <option value="oldest">Mais antigos</option>
        </select>
      </div>
      {currentFolder && <ActionMenu label={`Opções da pasta ${currentFolder.name}`}>
        <button type="button" onClick={() => setFolderDialog({ kind: 'folder', folder: currentFolder })}><Pencil size={16} /> Renomear pasta</button>
        <button type="button" className="danger-text" onClick={() => removeFolder(currentFolder)}><Trash2 size={16} /> Eliminar pasta</button>
      </ActionMenu>}
    </div>
    {points.length ? <>
      <div className="saved-points-map"><MapPanel routes={noRoutes} markers={markers} enabled={mapsEnabled} /></div>
      <div className="saved-points-toolbar">
        <label className="search-box"><Search size={16} aria-hidden="true" />
          <input type="search" aria-label="Pesquisar pontos" placeholder="Pesquisar pontos…" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        {!!selected.length && <span role="status">{selected.length} {selected.length === 1 ? 'ponto selecionado' : 'pontos selecionados'}</span>}
        {!!selected.length && !!folders.length && <button type="button" className="button secondary"
          onClick={() => setFolderDialog({ kind: 'move', points: selected })}><FolderInput size={17} /> Mover para pasta</button>}
        <button type="button" className="button secondary" disabled={selected.length < 2}
          onClick={() => createRoute(selected)}><RouteIcon size={17} /> Criar trajeto</button>
      </div>
      {shown.length ? <ul className="saved-point-list">{shown.map(point => {
        const label = savedPointName(point)
        const order = orderById.get(point.id)
        const folder = foldersById.get(point.folderId ?? '')
        return <li className="panel saved-point" key={point.id}>
          <div className="saved-point-label">
            <label className="saved-point-select">
              <input type="checkbox" checked={!!order} aria-label={`Selecionar ${label}`} onChange={event => {
                const checked = event.target.checked
                setSelection(current => checked ? [...current, point.id] : current.filter(id => id !== point.id))
              }} />
              {!!order && <span aria-label={`Ordem no trajeto: ${order}`}>{order}</span>}
            </label>
            <div><strong>{label}</strong>{point.name && <small>{coordinateText(point)}</small>}
              {!activeFilter && folder && <small>{folder.name}</small>}
              {sort !== 'name' && <small>Adicionado em {formatDate(point.createdAt)}</small>}
            </div>
          </div>
          <div className="actions saved-point-actions">
            <PointNavigation point={point} />
            <ActionMenu label={`Opções de ${label}`}>
              <button type="button" onClick={() => setDialog({ kind: 'edit', point })}><Pencil size={16} /> Editar</button>
              {!!folders.length && <button type="button" onClick={() => setFolderDialog({ kind: 'move', points: [point] })}>
                <FolderInput size={16} /> Mover para pasta
              </button>}
              <ArchiveAction archived={point.archived} onClick={() => archive(point)} />
              <button type="button" className="danger-text" onClick={() => remove(point)}><Trash2 size={16} /> Eliminar</button>
            </ActionMenu>
          </div>
        </li>
      })}</ul> : <Empty title="Não há pontos com essa pesquisa." />}
    </> : <div className="panel"><Empty icon={<MapPin />} title={showArchive ? 'Sem pontos arquivados' :
      activeFilter ? 'Sem pontos nesta pasta' : 'Ainda não tens pontos guardados'}
      text={showArchive ? undefined : 'Cola coordenadas ou importa marcadores exportados do Google My Maps.'} /></div>}
    {dialog && <PointEditor dialog={dialog} mapsEnabled={mapsEnabled} save={(points, expected) =>
      save(dialog.kind !== 'edit' && currentFolder ? points.map(point => ({ ...point, folderId: currentFolder.id })) : points, expected)}
      close={() => setDialog(undefined)} />}
    {folderDialog && <PointFolderEditor dialog={folderDialog} folders={orderedFolders} close={() => setFolderDialog(undefined)}
      saveFolder={async (folder, expected) => {
        await saveFolder(folder, expected)
        setFolderFilter(folder.id)
        setSelection([])
      }} movePoints={async (ids, folderId) => {
        await movePoints(ids, folderId)
        setSelection(current => current.filter(id => !ids.includes(id)))
      }} />}
  </>
}
