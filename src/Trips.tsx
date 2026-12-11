import { useMemo, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronUp, Clock3, FileUp, FolderOpen, GripVertical, Link2, Luggage, MapPin, Pencil, Plus, Route as RouteIcon, Search, Trash2 } from 'lucide-react'
import { MapPanel, mapColors } from './MapPanel.tsx'
import { OpenGoogle, type RouteActions } from './Routes.tsx'
import { PointEditor, PointNavigation, PointNotesTag, savedPointName, searchSavedPoints, visitMarker, type PointDialog } from './SavedPoints.tsx'
import { duration, formatDate, km, normalize, pointName, sum, tripRoutes, visitColors, type Route, type SavedPoint, type Status, type Trip } from './model.ts'
import { ActionMenu, ArchiveAction, ArchiveToggle, Cover, Empty, Field, Modal, PageTitle, StatusPicker } from './ui.tsx'
import { importMyMapsTrip, readMyMapsLink, type MyMapsTrip } from './transfer.ts'

export function TripLibrary({ trips, routes, add, view, edit, remove, archive, setStatus, importMap }: {
  trips: Trip[]; routes: Route[]; add: () => void; view: (trip: Trip) => void; edit: (trip: Trip) => void; remove: (trip: Trip) => void
  setStatus: (trip: Trip, status: Status) => Promise<void>
  archive: (trip: Trip) => void
  importMap: (data: MyMapsTrip) => Promise<void>
}) {
  const [showImport, setShowImport] = useState(false)
  const [showArchive, setShowArchive] = useState(false)
  const [search, setSearch] = useState('')
  const query = normalize(search.trim())
  const available = trips.filter(trip => !!trip.archived === showArchive)
  const ordered = available.filter(trip => normalize(trip.name).includes(query) || normalize(trip.destination).includes(query))
    .sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999') || a.name.localeCompare(b.name))
  return <>
    <PageTitle title="Viagens" detail="Organiza os teus trajetos por viagem, dia ou etapa."
      actions={<>
        {(showArchive || trips.some(trip => trip.archived)) && <ArchiveToggle showing={showArchive} toggle={() => setShowArchive(!showArchive)} />}
        <button className="button secondary" onClick={() => setShowImport(true)}><Link2 size={17} /> Importar do My Maps</button>
        <button className="button primary" onClick={add}><Plus size={18} /> Nova viagem</button></>} />
    {!!available.length && <div className="library-toolbar panel">
      <label className="search-box"><Search size={18} aria-hidden="true" /><input type="search" aria-label="Pesquisar viagens"
        placeholder="Pesquisar viagens…" value={search} onChange={event => setSearch(event.target.value)} /></label>
    </div>}
    {ordered.length ? <div className="trip-grid">{ordered.map(trip => {
      const legs = tripRoutes(routes, trip.id)
      return <article className="trip-card panel" key={trip.id}>
        <button className="cover-button" aria-label={`Ver ${trip.name}`} onClick={() => view(trip)}><Cover src={trip.cover} kind="trip" /></button>
        <div className="trip-card-body">
          <div className="section-line trip-card-heading">
            <button className="text-button route-name" onClick={() => view(trip)}>{trip.name}</button>
            <StatusPicker status={trip.status} label={`Estado da viagem ${trip.name}`} onChange={status => setStatus(trip, status)} />
            <ActionMenu label={`Ações de ${trip.name}`}>
              <button type="button" onClick={() => edit(trip)} aria-label={`Editar viagem ${trip.name}`}><Pencil size={16} /> Editar viagem</button>
              <ArchiveAction archived={trip.archived} onClick={() => archive(trip)} />
              <button type="button" className="danger-text" onClick={() => remove(trip)}
                aria-label={`Eliminar viagem ${trip.name}`}><Trash2 size={16} /> Eliminar viagem</button>
            </ActionMenu>
          </div>
          {trip.destination && <p><MapPin size={15} />{trip.destination}</p>}
          {(trip.start || trip.end) && <p><CalendarDays size={15} />{[trip.start, trip.end].filter(Boolean).map(formatDate).join(' – ')}</p>}
          <p><RouteIcon size={15} />{legs.length} {legs.length === 1 ? 'trajeto' : 'trajetos'} · {km(legs.some(leg => leg.distance !== undefined) ? sum(legs, 'distance') : undefined)}</p>
        </div>
      </article>
    })}</div> : <div className="panel">{available.length || showArchive
      ? <Empty icon={<Luggage size={24} />} title={available.length ? 'Não há viagens com essa pesquisa.' : 'Sem viagens arquivadas'} />
      : <Empty icon={<Luggage size={24} />} title="Ainda não tens viagens"
        text="Cria uma viagem e associa os trajetos que queres incluir." action="Nova viagem" onAction={add} />}</div>}
    {showImport && <MyMapsImport close={() => setShowImport(false)} save={importMap} />}
  </>
}

function MyMapsImport({ close, save, tripName }: {
  close: () => void; save: (data: MyMapsTrip) => Promise<void>; tripName?: string
}) {
  const [link, setLink] = useState('')
  const [data, setData] = useState<MyMapsTrip>()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = () => { if (!busy) close() }
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try { await action() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível importar o mapa.') }
    finally { setBusy(false) }
  }
  const load = async (request: () => Promise<MyMapsTrip>) => {
    const preview = await request()
    setData(preview)
    setName(preview.trip.name)
  }
  return <Modal title="Importar do My Maps" subtitle={tripName ? `Adicionar a «${tripName}»` : undefined} close={cancel} wide>
    <form className="form-shell" onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        if (!data) { await load(() => readMyMapsLink(link)); return }
        if (!tripName && !name.trim()) throw new Error('Introduz um nome para a viagem.')
        await save(tripName ? data : { ...data, trip: { ...data.trip, name: name.trim() } })
        close()
      })
    }}>
      <div className="modal-body">
        {!data ? <>
          <Field label="Link do Google My Maps" hint="Para ler o link, a app precisa de poder abrir o mapa sem iniciar sessão na Google."><input
            type="url" required disabled={busy} value={link} placeholder="https://www.google.com/maps/d/…"
            onChange={event => setLink(event.target.value)} /></Field>
          <div className="actions my-maps-file"><label className="button secondary upload"><FileUp size={16} /> Importar ficheiro KML/KMZ
            <input type="file" accept=".kml,.kmz" disabled={busy} onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void run(() => load(() => importMyMapsTrip(file)))
            }} />
          </label></div>
        </> : <div className="my-maps-preview">
          {!tripName && <Field label="Nome da viagem"><input value={name} onChange={event => setName(event.target.value)}
            required maxLength={180} disabled={busy} /></Field>}
          <p role="status">{data.routes.length} {data.routes.length === 1 ? 'trajeto' : 'trajetos'} · {data.visits.length} {data.visits.length === 1 ? 'ponto de visita' : 'pontos de visita'}</p>
          {!!data.routes.length && <details open><summary>Trajetos</summary>
            <ul>{data.routes.map(route => <li key={route.id}>{route.name} · {km(route.distance)}</li>)}</ul>
          </details>}
          {!!data.visits.length && <details><summary>Pontos de visita</summary>
            <ul>{data.visits.map(point => <li key={point.id}><MapPin size={14} style={{ color: visitColors[point.color ?? 'Laranja'] }} />
              {savedPointName(point)}</li>)}</ul>
          </details>}
        </div>}
      </div>
      <div className="modal-foot">
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button secondary" type="button" onClick={cancel} disabled={busy}>Cancelar</button>
        <button className="button primary" type="submit" disabled={busy || (data ? !tripName && !name.trim() : !link.trim())}>
          {busy ? (data ? 'A guardar…' : 'A ler o mapa…') : data ? (tripName ? 'Adicionar à viagem' : 'Criar viagem') : 'Pré-visualizar'}
        </button>
      </div>
    </form>
  </Modal>
}

function AddSavedRoute({ available, add, close }: {
  available: Route[]; add: (route: Route) => Promise<void>; close: () => void
}) {
  const [id, setId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const route = available.find(item => item.id === id)
  const cancel = () => { if (!busy) close() }
  return <Modal title="Adicionar trajeto guardado" close={cancel}>
    <form className="form-shell" onSubmit={async event => {
      event.preventDefault()
      if (!route || busy) return
      setError('')
      setBusy(true)
      try { await add(route); close() }
      catch (error) {
        setError(error instanceof Error ? error.message : 'Não foi possível adicionar o trajeto.')
        setBusy(false)
      }
    }}>
      <div className="modal-body">
        {available.length ? <Field label="Trajeto" hint={route?.tripId ? 'Será adicionada uma cópia. O trajeto original fica na outra viagem.' : undefined}>
          <select value={route?.id ?? ''} onChange={event => { setId(event.target.value); setError('') }} disabled={busy} required>
            <option value="" disabled>Escolhe um trajeto</option>
            {available.map(item => {
              const endpoints = [pointName(item.origin), pointName(item.destination)].filter(Boolean).join(' → ')
              return <option key={item.id} value={item.id}>{item.name}{endpoints && ` · ${endpoints}`}</option>
            })}
          </select>
        </Field> : <p className="form-hint">Não há trajetos guardados disponíveis para adicionar a esta viagem.</p>}
      </div>
      <div className="modal-foot">
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button secondary" type="button" onClick={cancel} disabled={busy}>Cancelar</button>
        <button className="button primary" disabled={!route || busy}>{busy ? 'A adicionar…' : 'Adicionar à viagem'}</button>
      </div>
    </form>
  </Modal>
}

function AddVisitPoints({ available, add, create, close }: {
  available: SavedPoint[]; add: (ids: string[]) => Promise<void>; create: () => void; close: () => void
}) {
  const [ids, setIds] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = () => { if (!busy) close() }
  const filtered = searchSavedPoints(available, query)
  return <Modal title="Adicionar pontos de visita" close={cancel}>
    <form className="form-shell" onSubmit={async event => {
      event.preventDefault()
      if (busy || !ids.length) return
      setBusy(true)
      setError('')
      try { await add(ids); close() }
      catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível adicionar os pontos.'); setBusy(false) }
    }}>
      <div className="modal-body">
        {available.length ? <>
          <label className="search-box"><input type="search" aria-label="Pesquisar pontos guardados" placeholder="Pesquisar pontos guardados…"
            value={query} onChange={event => setQuery(event.target.value)} /></label>
          <div className="visit-options">{filtered.map(point => <label key={point.id}>
            <input type="checkbox" aria-label={savedPointName(point)} checked={ids.includes(point.id)} disabled={busy} onChange={event => {
              const checked = event.target.checked
              setIds(current => checked ? [...current, point.id] : current.filter(id => id !== point.id))
            }} /><span className="visit-option-text">{savedPointName(point)}<PointNotesTag notes={point.notes} /></span>
          </label>)}</div>
          {!filtered.length && <p className="form-hint">Nenhum ponto corresponde à pesquisa.</p>}
        </> : <p className="form-hint">Não há outros pontos guardados para adicionar.</p>}
      </div>
      <div className="modal-foot">
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="button secondary" onClick={create} disabled={busy}><Plus size={16} /> Novas coordenadas</button>
        <button type="submit" className="button primary" disabled={!ids.length || busy}>{busy ? 'A adicionar…' : 'Adicionar à viagem'}</button>
      </div>
    </form>
  </Modal>
}

export function TripDetail({ trip, routes, actions, mapsEnabled, addExisting, edit, remove, archive, reorder, setStatus,
  savedPoints, savePoints, setVisitPoints, importMap }: {
  trip: Trip; routes: Route[]; actions: RouteActions; mapsEnabled: boolean
  addExisting: (route: Route) => Promise<void>
  edit: () => void; remove: () => void; archive: () => void; reorder: (routes: Route[]) => void
  setStatus: (trip: Trip, status: Status) => Promise<void>
  savedPoints: SavedPoint[]; savePoints: (points: SavedPoint[], expected?: string) => Promise<void>
  setVisitPoints: (ids: string[], include: boolean) => Promise<void>
  importMap: (data: MyMapsTrip) => Promise<void>
}) {
  const legs = useMemo(() => tripRoutes(routes, trip.id), [routes, trip.id])
  const [dragging, setDragging] = useState('')
  const [dropAt, setDropAt] = useState('')
  const [showMap, setShowMap] = useState(true)
  const [showSavedRoutes, setShowSavedRoutes] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [showVisitPicker, setShowVisitPicker] = useState(false)
  const [pointDialog, setPointDialog] = useState<PointDialog>()
  const [visitError, setVisitError] = useState('')
  const visits = useMemo(() => savedPoints.filter(point => point.tripIds?.includes(trip.id)), [savedPoints, trip.id])
  const markers = useMemo(() => visits.map(point => visitMarker(point, () => setPointDialog({ kind: 'edit', point }))), [visits])
  const move = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= legs.length || from === to) return
    const ordered = [...legs]
    const [route] = ordered.splice(from, 1)
    ordered.splice(to, 0, route)
    reorder(ordered)
  }
  const hasMapData = visits.length > 0 || legs.some(leg => leg.tracks.length ||
    [leg.origin, ...leg.waypoints, leg.destination].some(point => point.coords))
  const recorded = (field: 'distance' | 'duration' | 'stops') =>
    legs.some(leg => leg[field] !== undefined) ? sum(legs, field) : undefined
  return <>
    <PageTitle title={trip.name} detail={trip.destination} actions={<ActionMenu label={`Ações de ${trip.name}`}>
      <button type="button" onClick={edit}><Pencil size={16} /> Editar viagem</button>
      <ArchiveAction archived={trip.archived} onClick={archive} />
      <button type="button" className="danger-text" onClick={remove}><Trash2 size={16} /> Eliminar viagem</button>
    </ActionMenu>} />
    <section className="panel details-panel">
      {trip.cover && <div className="trip-detail-cover"><Cover src={trip.cover} kind="trip" /></div>}
      <StatusPicker status={trip.status} label={`Estado da viagem ${trip.name}`} onChange={status => setStatus(trip, status)} />
      <div className="facts">
        <div><CalendarDays size={17} /><span>Início</span><strong>{formatDate(trip.start)}</strong></div>
        <div><CalendarDays size={17} /><span>Fim</span><strong>{formatDate(trip.end)}</strong></div>
        <div><RouteIcon size={17} /><span>Distância registada</span><strong>{km(recorded('distance'))}</strong></div>
        <div><Clock3 size={17} /><span>Duração registada</span><strong>{duration(recorded('duration'))}</strong></div>
        <div><Clock3 size={17} /><span>Tempo para paragens</span><strong>{duration(recorded('stops'))}</strong></div>
      </div>
      {legs.some(leg => leg.distance === undefined || leg.duration === undefined) &&
        <p className="form-hint">Há trajetos sem distância ou duração. Usa «Editar trajeto» na etapa para preencher os valores.</p>}
      {trip.description && <section><h2>Descrição</h2><p>{trip.description}</p></section>}
      {trip.notes && <section><h2>Notas gerais</h2><p>{trip.notes}</p></section>}
    </section>
    <section className="trip-stages">
      <div className="section-line"><h2>Trajetos e etapas</h2><div className="actions">
        <button className="button secondary" onClick={() => setShowImport(true)}><Link2 size={17} /> Importar do My Maps</button>
        <button className="button secondary" onClick={() => setShowSavedRoutes(true)}><FolderOpen size={17} /> Adicionar trajeto guardado</button>
        <button className="button secondary" onClick={() => setShowVisitPicker(true)}><MapPin size={17} /> Adicionar pontos de visita</button>
        {hasMapData && <button className="button secondary" onClick={() => setShowMap(!showMap)}>
          <MapPin size={17} />{showMap ? 'Ocultar mapa geral' : 'Ver mapa geral'}
        </button>}
      </div></div>
      {showMap && hasMapData && <MapPanel routes={legs} markers={markers} enabled={mapsEnabled} onCalculate={actions.calculate} />}
      {legs.length ? <ol className="panel stages-list">{legs.map((leg, index) => <li key={leg.id}
        className={dropAt === leg.id && dragging !== leg.id ? 'drop-target' : ''}
        onDragOver={event => { if (dragging) { event.preventDefault(); setDropAt(leg.id) } }}
        onDrop={event => { event.preventDefault(); move(legs.findIndex(route => route.id === dragging), index); setDragging(''); setDropAt('') }}>
        <div className="stage-handle" title="Arrastar para alterar a ordem" draggable={legs.length > 1} onDragStart={event => {
          event.dataTransfer.setData('text/plain', leg.id); event.dataTransfer.effectAllowed = 'move'; setDragging(leg.id)
        }} onDragEnd={() => { setDragging(''); setDropAt('') }}><GripVertical size={20} /></div>
        <span className="stage-color" style={{ background: mapColors[index % mapColors.length] }} />
        <div className="stage-main"><button className="text-button route-name" onClick={() => actions.view(leg)}>{leg.name}</button>
          <p>{leg.stage || 'Sem dia ou etapa'} · {km(leg.distance)} · {duration(leg.duration)}</p></div>
        <div className="stage-actions">
          <button className="icon-button" type="button" title="Editar trajeto" aria-label={`Editar trajeto ${leg.name}`}
            onClick={() => actions.edit(leg)}><Pencil size={17} /></button>
          <button className="icon-button" type="button" aria-label={`Subir ${leg.name}`} disabled={index === 0} onClick={() => move(index, index - 1)}><ChevronUp size={17} /></button>
          <button className="icon-button" type="button" aria-label={`Descer ${leg.name}`} disabled={index === legs.length - 1} onClick={() => move(index, index + 1)}><ChevronDown size={17} /></button>
          <OpenGoogle route={leg} actions={actions} />
        </div>
      </li>)}</ol> : <div className="panel"><Empty title="Esta viagem ainda não tem trajetos"
        text="Cria um trajeto ou escolhe um da biblioteca." /></div>}
    </section>
    {!!visits.length && <section>
      <div className="section-line"><h2>Pontos de visita</h2></div>
      {visitError && <p className="error" role="alert">{visitError}</p>}
      <ul className="saved-point-list">{visits.map(point => <li className="panel saved-point" key={point.id}>
        <button type="button" className="text-button saved-point-label" onClick={() => setPointDialog({ kind: 'edit', point })}>
          <MapPin size={18} style={{ color: visitColors[point.color ?? 'Laranja'] }} />{savedPointName(point)}
        </button>
        <div className="actions saved-point-actions">
          <PointNavigation point={point} />
          <ActionMenu label={`Opções de ${savedPointName(point)}`}>
            <button type="button" onClick={async () => {
              setVisitError('')
              try { await setVisitPoints([point.id], false) }
              catch (reason) { setVisitError(reason instanceof Error ? reason.message : 'Não foi possível retirar o ponto.') }
            }}>Retirar da viagem</button>
          </ActionMenu>
        </div>
      </li>)}</ul>
    </section>}
    {showSavedRoutes && <AddSavedRoute available={routes.filter(route => !route.archived && route.tripId !== trip.id).sort((a, b) => a.name.localeCompare(b.name, 'pt-PT'))}
      add={addExisting} close={() => setShowSavedRoutes(false)} />}
    {showImport && <MyMapsImport tripName={trip.name} close={() => setShowImport(false)}
      save={async data => { await importMap(data); setShowMap(true) }} />}
    {showVisitPicker && <AddVisitPoints available={savedPoints.filter(point => !point.archived && !point.tripIds?.includes(trip.id))
      .sort((a, b) => savedPointName(a).localeCompare(savedPointName(b), 'pt-PT'))}
      add={async ids => { await setVisitPoints(ids, true); setShowMap(true) }} close={() => setShowVisitPicker(false)}
      create={() => { setShowVisitPicker(false); setPointDialog({ kind: 'paste' }) }} />}
    {pointDialog && <PointEditor dialog={pointDialog} mapsEnabled={mapsEnabled} save={async (points, expected) => {
      await savePoints(points, expected)
      setShowMap(true)
    }} close={() => setPointDialog(undefined)} />}
  </>
}
