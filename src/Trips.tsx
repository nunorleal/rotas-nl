import { useMemo, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronUp, Clock3, FolderOpen, GripVertical, Luggage, MapPin, Pencil, Plus, Route as RouteIcon, Trash2 } from 'lucide-react'
import { MapPanel, mapColors } from './MapPanel.tsx'
import { OpenGoogle, type RouteActions } from './Routes.tsx'
import { duration, formatDate, km, pointName, sum, tripRoutes, type Route, type Status, type Trip } from './model.ts'
import { Cover, Empty, Field, Modal, PageTitle, StatusPicker } from './ui.tsx'

export function TripLibrary({ trips, routes, add, view, edit, remove, setStatus }: {
  trips: Trip[]; routes: Route[]; add: () => void; view: (trip: Trip) => void; edit: (trip: Trip) => void; remove: (trip: Trip) => void
  setStatus: (trip: Trip, status: Status) => Promise<void>
}) {
  const ordered = [...trips].sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999') || a.name.localeCompare(b.name))
  return <>
    <PageTitle title="Viagens" detail="Organiza os teus trajetos por viagem, dia ou etapa."
      actions={<button className="button primary" onClick={add}><Plus size={18} /> Nova viagem</button>} />
    {ordered.length ? <div className="trip-grid">{ordered.map(trip => {
      const legs = tripRoutes(routes, trip.id)
      return <article className="trip-card panel" key={trip.id}>
        <button className="cover-button" aria-label={`Ver ${trip.name}`} onClick={() => view(trip)}><Cover src={trip.cover} kind="trip" /></button>
        <div className="trip-card-body">
          <div className="section-line">
            <button className="text-button route-name" onClick={() => view(trip)}>{trip.name}</button>
            <StatusPicker status={trip.status} label={`Estado da viagem ${trip.name}`} onChange={status => setStatus(trip, status)} />
          </div>
          {trip.destination && <p><MapPin size={15} />{trip.destination}</p>}
          {(trip.start || trip.end) && <p><CalendarDays size={15} />{[trip.start, trip.end].filter(Boolean).map(formatDate).join(' – ')}</p>}
          <p><RouteIcon size={15} />{legs.length} {legs.length === 1 ? 'trajeto' : 'trajetos'} · {km(legs.some(leg => leg.distance !== undefined) ? sum(legs, 'distance') : undefined)}</p>
          <div className="actions trip-edit">
            <button className="button secondary small" onClick={() => edit(trip)} aria-label={`Editar viagem ${trip.name}`}>
              <Pencil size={15} /> Editar viagem
            </button>
            <button className="button secondary small danger-text" onClick={() => remove(trip)} aria-label={`Eliminar viagem ${trip.name}`}>
              <Trash2 size={15} /> Eliminar
            </button>
          </div>
        </div>
      </article>
    })}</div> : <div className="panel"><Empty icon={<Luggage size={24} />} title="Ainda não tens viagens"
      text="Cria uma viagem e associa os trajetos que queres incluir." action="Nova viagem" onAction={add} /></div>}
  </>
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

export function TripDetail({ trip, routes, actions, mapsEnabled, add, addExisting, edit, remove, reorder, setStatus }: {
  trip: Trip; routes: Route[]; actions: RouteActions; mapsEnabled: boolean; add: () => void
  addExisting: (route: Route) => Promise<void>
  edit: () => void; remove: () => void; reorder: (routes: Route[]) => void
  setStatus: (trip: Trip, status: Status) => Promise<void>
}) {
  const legs = useMemo(() => tripRoutes(routes, trip.id), [routes, trip.id])
  const [dragging, setDragging] = useState('')
  const [dropAt, setDropAt] = useState('')
  const [showMap, setShowMap] = useState(true)
  const [showSavedRoutes, setShowSavedRoutes] = useState(false)
  const move = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= legs.length || from === to) return
    const ordered = [...legs]
    const [route] = ordered.splice(from, 1)
    ordered.splice(to, 0, route)
    reorder(ordered)
  }
  const hasMapData = legs.some(leg => leg.tracks.length || [leg.origin, ...leg.waypoints, leg.destination].some(point => point.coords))
  const recorded = (field: 'distance' | 'duration' | 'stops') =>
    legs.some(leg => leg[field] !== undefined) ? sum(legs, field) : undefined
  return <>
    <PageTitle title={trip.name} detail={trip.destination} actions={<>
      <button className="button secondary" onClick={edit}><Pencil size={17} /> Editar viagem</button>
      <button className="button secondary danger-text" onClick={remove}><Trash2 size={17} /> Eliminar</button>
      <button className="button primary" onClick={add}><Plus size={18} /> Novo trajeto</button>
    </>} />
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
        <button className="button secondary" onClick={() => setShowSavedRoutes(true)}><FolderOpen size={17} /> Adicionar trajeto guardado</button>
        {hasMapData && <button className="button secondary" onClick={() => setShowMap(!showMap)}>
          <MapPin size={17} />{showMap ? 'Ocultar mapa geral' : 'Ver mapa geral'}
        </button>}
      </div></div>
      {showMap && hasMapData && <MapPanel routes={legs} enabled={mapsEnabled} onCalculate={actions.calculate} />}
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
    {showSavedRoutes && <AddSavedRoute available={routes.filter(route => route.tripId !== trip.id).sort((a, b) => a.name.localeCompare(b.name, 'pt-PT'))}
      add={addExisting} close={() => setShowSavedRoutes(false)} />}
  </>
}
