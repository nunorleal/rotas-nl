import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ChevronDown, ChevronUp, ExternalLink, Link2, Plus, Sparkles, Trash2 } from 'lucide-react'
import { interpretLink, canResolveShortLinks, compute, hasServerFunctions, routeKey, type Computed } from './google.ts'
import { googleLink, isShortLink, myMapsExportUrl } from './links.ts'
import { categoryIcons, clearStaleOpenRoute, coordinates, currentOpenRoute, duration, km, modes, newPoint, openUrl, pointName, pointValue, statuses, today, travelSummary, withOpenRoute, type Category, type CategoryIcon, type Mode, type Point, type Route, type Status, type Trip } from './model.ts'
import { calculateOpenRoute, identifyLocality, needsRoadCalculation, openRouteKey } from './openrouteservice.ts'
import { MapPanel } from './MapPanel.tsx'
import { Field, Modal, NavigationLogo, PhotoField, categoryGlyphs, categoryIconLabels } from './ui.tsx'

const numeric = (value: string) => value === '' ? undefined : Number(value)
const message = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível guardar a alteração.'
const endpoints = ['origin', 'destination'] as const

function unnamedEndpoints(route: Route) {
  return endpoints.flatMap(endpoint => {
    const point = route[endpoint]
    return point.coords && !pointName(point) ? [{ endpoint, coords: point.coords }] : []
  })
}

function useForm() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const run = async (label: string, operation: () => Promise<void>) => {
    setError(''); setBusy(label)
    try { await operation() }
    catch (error) { setError(message(error)) }
    finally { setBusy('') }
  }
  return { busy, error, run }
}

function CoordinatesInput({ point, onChange, id }: { point: Point; onChange: (point: Point) => void; id?: string }) {
  const current = point.coords ? point.coords.lat + ', ' + point.coords.lng : ''
  const [text, setText] = useState(current)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (document.activeElement !== input.current) {
      input.current?.setCustomValidity('')
      setText(current)
    }
  }, [current])
  return <input ref={input} id={id} value={text} placeholder="38.72, -9.14" maxLength={80}
    onBlur={event => { if (event.currentTarget.validity.valid) setText(current) }}
    onChange={event => {
      const next = event.currentTarget.value
      const coords = coordinates(next)
      event.currentTarget.setCustomValidity(!next.trim() || coords ? '' : 'Introduz latitude e longitude separadas por vírgula.')
      setText(next)
      if (!next.trim() || coords) onChange({ ...point, coords })
    }} />
}

export function RouteEditor({ initial, editing, categories, trips, token, mapsEnabled, onSave, onClose }: {
  initial: Route; editing: boolean; categories: Category[]; trips: Trip[]; token?: string; mapsEnabled: boolean
  onSave: (route: Route) => Promise<void>; onClose: () => void
}) {
  const [route, setRoute] = useState(initial)
  const [expandedLink, setExpandedLink] = useState('')
  const [useManualLink, setUseManualLink] = useState(false)
  const [summary, setSummary] = useState('')
  const [summaryFeedback, setSummaryFeedback] = useState('')
  const [feedback, setFeedback] = useState('')
  const [localityFeedback, setLocalityFeedback] = useState('')
  const [showPreview, setShowPreview] = useState(false)
  const [computed, setComputed] = useState<{ key: string; value: Computed }>()
  const { busy, error, run } = useForm()
  const result = computed?.key === routeKey(route) ? computed.value : undefined
  const original = googleLink(route.originalUrl.trim())
  const manualExpansion = (!canResolveShortLinks || useManualLink) && original && isShortLink(original)
  const set = <K extends keyof Route,>(key: K, value: Route[K]) => setRoute(current => ({ ...current, [key]: value }))
  const close = () => {
    if (!busy && (route === initial || window.confirm('Descartar as alterações deste trajeto?'))) onClose()
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    void run('save', async () => {
      const link = route.originalUrl.trim()
      if (!route.name.trim()) throw new Error('Introduz um nome para o trajeto.')
      if (myMapsExportUrl(link)) throw new Error('Para usar um link do My Maps, abre a viagem e escolhe «Importar do My Maps».')
      if (link && !googleLink(link)) throw new Error('Introduz um link HTTPS válido do Google Maps.')
      if (route.waypoints.some(point => !pointValue(point))) throw new Error('Preenche ou remove os pontos de passagem em branco.')
      const alreadyImported = route.source === 'file'
      const draft = clearStaleOpenRoute(route)
      const legs = [draft.origin, ...draft.waypoints]
      const legTotal = (key: 'km' | 'min') => legs.every(point => point[key] !== undefined)
        ? legs.reduce((total, point) => total + point[key]!, 0) : undefined
      await onSave({
        ...draft, name: route.name.trim(), originalUrl: link,
        source: alreadyImported ? 'file' : link ? 'link' : 'manual',
        distance: draft.distance ?? legTotal('km'), duration: draft.duration ?? legTotal('min'),
        completed: route.status === 'Realizado' ? route.completed || today() : route.completed,
      })
    })
  }
  async function applyOpenRoute(draft: Route, key: string) {
    const estimate = await calculateOpenRoute(draft, key)
    setRoute(current => withOpenRoute(current, estimate))
    setShowPreview(true)
  }
  async function fillEndpointNames(draft: Route, key: string) {
    const unnamed = unnamedEndpoints(draft)
    if (!unnamed.length) return
    const results = await Promise.allSettled(unnamed.map(({ coords }) => identifyLocality(coords, key)))
    const names = results.flatMap((result, index) =>
      result.status === 'fulfilled' && result.value ? [{ ...unnamed[index], label: result.value }] : [])
    if (names.length) setRoute(current => {
      const next = { ...current }
      for (const { endpoint, coords, label } of names) {
        const point = current[endpoint]
        if (!pointName(point) && point.coords?.lat === coords.lat && point.coords?.lng === coords.lng) {
          next[endpoint] = { ...point, label }
        }
      }
      return next
    })
    setLocalityFeedback(names.length === unnamed.length ? 'Confirma as localidades sugeridas antes de guardar.'
      : 'Escreve os nomes em falta nos campos Partida e Destino.')
  }
  const fromLink = (input: string, expanded: boolean) => void run('link', async () => {
    setFeedback('')
    setLocalityFeedback('')
    const link = input.trim()
    if (myMapsExportUrl(link)) throw new Error('Para usar um link do My Maps, abre a viagem e escolhe «Importar do My Maps».')
    const full = googleLink(link)
    if (expanded) {
      if (!full || isShortLink(full)) throw new Error('Cola o endereço completo da barra do navegador depois de abrir o link curto.')
    }
    const points = await interpretLink(link).catch(error => {
      if (full && isShortLink(full)) setUseManualLink(true)
      throw error
    })
    if (!points.origin && !points.destination && !points.waypoints.length) {
      setFeedback('Este link não indica os pontos num formato legível. Podes preenchê-los abaixo.')
      return
    }
    const importPoint = (label: string, coords: Point['coords'], saved?: Point) => {
      if (saved?.label === label) return { ...saved, coords: saved.coords ?? coords }
      const incoming = newPoint(label, coords)
      return saved?.coords && incoming.coords && !pointName(incoming) &&
        saved.coords.lat === incoming.coords.lat && saved.coords.lng === incoming.coords.lng ? saved : incoming
    }
    const parsed = {
      origin: points.origin ? importPoint(points.origin, points.coordinates?.[0], route.origin) : route.origin,
      destination: points.destination ? importPoint(points.destination, points.coordinates?.at(-1), route.destination) : route.destination,
      waypoints: points.waypoints.map((point, index) =>
        importPoint(point, points.coordinates?.[index + 1], route.waypoints[index])),
    }
    const draft = clearStaleOpenRoute({ ...route, ...parsed })
    setRoute(current => ({ ...draft, originalUrl: current.originalUrl }))
    const labels = [points.origin, ...points.waypoints, points.destination]
    const plotted = labels.filter((label, index) => points.coordinates?.[index] || coordinates(label)).length
    const pointCount = labels.length
    setFeedback(plotted ? `${plotted === pointCount ? plotted : `${plotted} de ${pointCount}`} pontos com coordenadas. Confirma os pontos antes de guardar.`
      : 'Confirma os pontos identificados antes de guardar. O traçado precisa de coordenadas.')
    setShowPreview(true)
    const key = openRouteKey()
    if (!key) return
    const [road] = await Promise.allSettled([
      needsRoadCalculation(draft) ? applyOpenRoute(draft, key) : undefined,
      fillEndpointNames(draft, key),
    ])
    if (road.status === 'rejected') throw road.reason
  })
  const recalculate = () => void run('google', async () => {
    if (!token) throw new Error('Inicia sessão nas Definições para usar o cálculo Google.')
    if (result) return
    const value = await compute(route, token)
    setComputed({ key: routeKey(route), value })
    setShowPreview(true)
  })
  const points = [route.origin, ...route.waypoints, route.destination]
  const identifyEndpoints = () => void run('localities', async () => {
    setLocalityFeedback('')
    const key = openRouteKey()
    if (!key) throw new Error('Guarda a chave do openrouteservice nas Definições ou escreve os nomes nos campos Partida e Destino.')
    await fillEndpointNames(route, key)
  })
  function editPoint(index: number, point: Point) {
    if (index === 0) set('origin', point)
    else if (index === points.length - 1) set('destination', point)
    else set('waypoints', route.waypoints.map((previous, i) => i === index - 1 ? point : previous))
  }
  function movePoint(from: number, to: number) {
    const next = [...route.waypoints]
    ;[next[from], next[to]] = [next[to], next[from]]
    set('waypoints', next.map(point => ({ ...point, km: undefined, min: undefined })))
    set('origin', { ...route.origin, km: undefined, min: undefined })
  }
  const updateLabel = (point: Point, label: string) => ({
    ...point, label, coords: coordinates(label) ?? (coordinates(point.label) ? undefined : point.coords),
  })
  return <Modal title={editing ? 'Editar trajeto' : 'Adicionar trajeto'} subtitle="Guarda um link do Google Maps ou preenche os dados do percurso." close={close} wide>
    <form onSubmit={save} className="form-shell">
      <div className="modal-body"><fieldset className="form-grid" disabled={!!busy}>
        <div className="link-box full">
          <Field label="Link original do Google Maps" wide>
            <input inputMode="url" value={route.originalUrl} maxLength={16000} placeholder="https://maps.app.goo.gl/…"
              onChange={event => { set('originalUrl', event.target.value); setExpandedLink(''); setUseManualLink(false); setFeedback('') }}
              onPaste={event => {
                const link = event.clipboardData.getData('text').trim()
                const parsed = googleLink(link)
                if (!parsed || (!canResolveShortLinks && isShortLink(parsed))) return
                event.preventDefault()
                set('originalUrl', link)
                setExpandedLink('')
                setUseManualLink(false)
                fromLink(link, false)
              }} />
          </Field>
          {manualExpansion && <div className="link-expansion">
            <a className="button secondary" href={original.href} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /> Abrir link curto</a>
            <Field label="Endereço completo do Google Maps" hint="Depois de abrir o link curto, copia o endereço da barra do navegador. O link original será guardado.">
              <input inputMode="url" value={expandedLink} maxLength={16000} placeholder="https://www.google.com/maps/dir/…"
                onChange={event => { setExpandedLink(event.target.value); setFeedback('') }} />
            </Field>
          </div>}
          <button type="button" className="button secondary" disabled={!(manualExpansion ? expandedLink : route.originalUrl).trim()}
            onClick={() => fromLink(manualExpansion ? expandedLink : route.originalUrl, !!manualExpansion)}>
            <Link2 size={17} />{busy === 'link' ? 'A interpretar…' : 'Interpretar link'}
          </button>
          {feedback && <p className="form-hint" role="status">{feedback}</p>}
        </div>
        <Field label="Nome do trajeto" wide><input required maxLength={180} value={route.name} placeholder="Nome do percurso"
          onChange={event => set('name', event.target.value)} /></Field>
        <div className="edit-section form-grid full">
          <h3 className="full">Nomes no cartão</h3>
          {endpoints.map(endpoint => <Field key={endpoint} label={endpoint === 'origin' ? 'Partida' : 'Destino'}>
            <input value={coordinates(route[endpoint].label) ? '' : route[endpoint].label} maxLength={300} placeholder="Nome ou localidade"
              onChange={event => set(endpoint, { ...route[endpoint], label: event.target.value })} />
          </Field>)}
          {unnamedEndpoints(route).length > 0 && <div className="actions full">
            <button type="button" className="button secondary small" onClick={identifyEndpoints}>
              {busy === 'localities' ? 'A identificar…' : 'Identificar partida e destino'}
            </button>
          </div>}
          {localityFeedback && <p className="form-hint full" role="status">{localityFeedback}</p>}
        </div>
        <Field label="Categoria"><select value={route.categoryId} onChange={event => set('categoryId', event.target.value)}>
          <option value="">Sem categoria</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select></Field>
        <Field label="Estado"><select value={route.status} onChange={event => set('status', event.target.value as Status)}>
          {statuses.map(status => <option key={status}>{status}</option>)}</select></Field>
        <div className="edit-section form-grid full">
          <div className="section-line full"><h3>Distância e tempo</h3>
            {openUrl(route) && <a className="button google-maps small" href={openUrl(route)}
              target="_blank" rel="noopener noreferrer"><NavigationLogo service="google-maps" /> Ver no Google Maps</a>}
          </div>
          <Field label="Distância total (km)"><input type="number" min="0" step="any" value={route.distance ?? ''}
            onChange={event => set('distance', numeric(event.target.value))} /></Field>
          <Field label="Duração estimada (min)"><input type="number" min="0" step="any" value={route.duration ?? ''}
            onChange={event => set('duration', numeric(event.target.value))} /></Field>
          <div className="actions full">
            <button type="button" className="button secondary" disabled={!openRouteKey() || route.mode === 'transit' || !!currentOpenRoute(route)}
              onClick={() => void run('openroute', () => applyOpenRoute(route, openRouteKey()))}>
              <Sparkles size={16} />{busy === 'openroute' ? 'A calcular…' : 'Calcular com openrouteservice'}</button>
          </div>
          <p className="form-hint full">{!openRouteKey() ? 'Adiciona a tua chave gratuita em Definições → openrouteservice.'
            : route.mode === 'transit' ? 'O cálculo está disponível para carro, mota com perfil de carro, bicicleta e caminhada.'
            : currentOpenRoute(route) ? 'Traçado calculado pelo openrouteservice. Podes rever os valores antes de guardar.'
            : route.mode === 'two-wheeler' ? 'Para mota, o cálculo utiliza o perfil de carro.'
            : 'O cálculo usa as coordenadas da partida, do destino e das paragens.'}</p>
          <div className="link-box full">
            <Field label="Resumo de uma rota no Google Maps">
              <input value={summary} maxLength={300} placeholder="Ex. 4 h 22 min (215 km)" onChange={event => {
                setSummary(event.target.value)
                setSummaryFeedback('')
              }} />
            </Field>
            <button type="button" className="button secondary" disabled={!summary.trim()} onClick={() => {
              const metrics = travelSummary(summary)
              if (!metrics) {
                setSummaryFeedback('Cola um único resumo com os quilómetros e o tempo, ou preenche os valores acima.')
                return
              }
              setRoute(current => ({ ...current, ...metrics }))
              setSummaryFeedback(`Valores preenchidos · ${km(metrics.distance)} · ${duration(metrics.duration)}.`)
            }}>Usar valores</button>
            {summaryFeedback && <p className="form-hint" role="status">{summaryFeedback}</p>}
          </div>
        </div>
        <div className="full edit-section">
          <div className="section-line"><h3>Percurso</h3>
            <button type="button" className="button secondary small" onClick={() => set('waypoints', [...route.waypoints, newPoint()])}><Plus size={16} /> Ponto de passagem</button>
          </div>
          <div className="point-editor">
            {points.map((point, index) => {
              const first = index === 0, last = index === points.length - 1
              const label = first ? 'Partida' : last ? 'Destino' : 'Ponto ' + index
              return <div className="point-edit-row" key={point.id}>
                <span className={`point-marker ${first ? 'start' : last ? 'finish' : ''}`}>{first ? 'P' : last ? 'D' : index}</span>
                <div className="point-detail-edit form-grid">
                  {!first && !last && <Field label={label} wide><input value={point.label} maxLength={300} placeholder="Localidade ou coordenadas"
                    onChange={event => editPoint(index, updateLabel(point, event.target.value))} /></Field>}
                  <Field label={first || last ? `Coordenadas · ${label}` : 'Coordenadas'} wide><CoordinatesInput point={point} onChange={value => editPoint(index, value)} /></Field>
                  {!last && <>
                    <Field label="Distância até ao próximo (km)"><input type="number" min="0" step="any" value={point.km ?? ''}
                       onChange={event => editPoint(index, { ...point, km: numeric(event.target.value) })} /></Field>
                    <Field label="Duração até ao próximo (min)"><input type="number" min="0" step="any" value={point.min ?? ''}
                       onChange={event => editPoint(index, { ...point, min: numeric(event.target.value) })} /></Field>
                  </>}
                </div>
                {!first && !last && <div className="point-actions">
                  <button type="button" className="icon-button" aria-label={`Subir ponto ${index}`} disabled={index === 1}
                    onClick={() => movePoint(index - 1, index - 2)}><ChevronUp size={15} /></button>
                  <button type="button" className="icon-button" aria-label={`Descer ponto ${index}`} disabled={index === route.waypoints.length}
                    onClick={() => movePoint(index - 1, index)}><ChevronDown size={15} /></button>
                  <button type="button" className="icon-button danger-text" aria-label={`Remover ponto ${index}`} onClick={() => {
                    set('waypoints', route.waypoints.filter((_, i) => i !== index - 1).map(point => ({ ...point, km: undefined, min: undefined })))
                    set('origin', { ...route.origin, km: undefined, min: undefined })
                  }}><Trash2 size={15} /></button>
                </div>}
              </div>
            })}
          </div>
          <div className="actions">
            <button type="button" className="button secondary" onClick={() => setShowPreview(value => !value)}>{showPreview ? 'Ocultar pré-visualização' : 'Pré-visualizar'}</button>
            {mapsEnabled && hasServerFunctions && <button type="button" className="button secondary" disabled={!pointValue(route.origin) || !pointValue(route.destination) || !!result}
              onClick={recalculate}><Sparkles size={16} />{busy === 'google' ? 'A calcular…' : 'Calcular com a Google'}</button>}
          </div>
          {result && <p className="notice" role="status">Estimativa recalculada pela Google · {km(result.km)} · {duration(result.min)}. Disponível nesta sessão.</p>}
          {showPreview && <MapPanel routes={[route]} calculated={result} enabled={mapsEnabled} fullscreen={false} />}
          {route.tracks.length > 0 && <p className="form-hint">Traçado importado de um ficheiro. Os pontos podem ser editados separadamente.</p>}
        </div>
        <Field label="Tempo para paragens (min)"><input type="number" min="0" step="any" value={route.stops ?? ''}
          onChange={event => set('stops', numeric(event.target.value))} /></Field>
        <Field label="Data prevista"><input type="date" value={route.planned} onChange={event => set('planned', event.target.value)} /></Field>
        <Field label="Data de realização"><input type="date" value={route.completed} onChange={event => set('completed', event.target.value)} /></Field>
        <Field label="Viagem"><select value={route.tripId} onChange={event => set('tripId', event.target.value)}>
          <option value="">Sem viagem</option>{trips.map(trip => <option key={trip.id} value={trip.id}>{trip.name}</option>)}
        </select></Field>
        {route.tripId && <Field label="Dia ou etapa"><input value={route.stage} maxLength={120} placeholder="Dia 1"
          onChange={event => set('stage', event.target.value)} /></Field>}
        <Field label="Descrição" wide><textarea value={route.description} maxLength={10000} onChange={event => set('description', event.target.value)} /></Field>
        <Field label="Notas pessoais" wide><textarea value={route.notes} maxLength={12000} onChange={event => set('notes', event.target.value)} /></Field>
        <PhotoField value={route.cover} onChange={value => set('cover', value)} />
        <div className="edit-section full">
          <h3>Preferências de navegação</h3>
          <Field label="Transporte"><select value={route.mode} onChange={event => set('mode', event.target.value as Mode)}>
            {Object.entries(modes).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></Field>
          <div className="checks">
            {([['tolls', 'Evitar portagens'], ['highways', 'Evitar autoestradas'], ['ferries', 'Evitar ferries'],
              ['scenic', 'Preferir estradas panorâmicas'], ['favorite', 'Adicionar aos favoritos']] as const).map(([key, label]) =>
              <label key={key}><input type="checkbox" checked={route[key]} onChange={event => set(key, event.target.checked)} />{label}</label>)}
          </div>
          {route.scenic && <p className="form-hint">Adiciona pontos de passagem nas estradas panorâmicas que queres percorrer.</p>}
        </div>
      </fieldset></div>
      <div className="modal-foot">{error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="button secondary" onClick={close} disabled={!!busy}>Cancelar</button>
        <button className="button primary" disabled={!!busy}>{busy === 'save' ? 'A guardar…' : 'Guardar trajeto'}</button>
      </div>
    </form>
  </Modal>
}

export function TripEditor({ initial, editing, onSave, onClose }: { initial: Trip; editing: boolean; onSave: (trip: Trip) => Promise<void>; onClose: () => void }) {
  const [trip, setTrip] = useState(initial)
  const { busy, error, run } = useForm()
  const set = <K extends keyof Trip,>(key: K, value: Trip[K]) => setTrip(current => ({ ...current, [key]: value }))
  const close = () => { if (!busy && (trip === initial || window.confirm('Descartar as alterações desta viagem?'))) onClose() }
  return <Modal title={editing ? 'Editar viagem' : 'Nova viagem'} subtitle="Reúne os trajetos de uma viagem e organiza-os por dia ou etapa." close={close}>
    <form className="form-shell" onSubmit={event => {
      event.preventDefault()
      void run('save', async () => {
        if (!trip.name.trim()) throw new Error('Introduz um nome para a viagem.')
        if (trip.start && trip.end && trip.end < trip.start) throw new Error('O fim deve ser igual ou posterior ao início.')
        await onSave({ ...trip, name: trip.name.trim() })
      })
    }}>
      <div className="modal-body"><fieldset className="form-grid" disabled={!!busy}>
        <Field label="Nome" wide><input required value={trip.name} maxLength={180} onChange={event => set('name', event.target.value)} /></Field>
        <Field label="Destino"><input value={trip.destination} maxLength={300} onChange={event => set('destination', event.target.value)} /></Field>
        <Field label="Estado"><select value={trip.status} onChange={event => set('status', event.target.value as Status)}>
          {statuses.map(status => <option key={status}>{status}</option>)}</select></Field>
        <Field label="Data de início"><input type="date" value={trip.start} onChange={event => set('start', event.target.value)} /></Field>
        <Field label="Data de fim"><input type="date" min={trip.start || undefined} value={trip.end} onChange={event => set('end', event.target.value)} /></Field>
        <Field label="Descrição" wide><textarea value={trip.description} maxLength={10000} onChange={event => set('description', event.target.value)} /></Field>
        <Field label="Notas gerais" wide><textarea value={trip.notes} maxLength={12000} onChange={event => set('notes', event.target.value)} /></Field>
        <PhotoField value={trip.cover} onChange={value => set('cover', value)} />
      </fieldset></div>
      <div className="modal-foot">{error && <p role="alert" className="error">{error}</p>}
        <button type="button" className="button secondary" onClick={close} disabled={!!busy}>Cancelar</button>
        <button className="button primary" disabled={!!busy}>{busy ? 'A guardar…' : 'Guardar viagem'}</button>
      </div>
    </form>
  </Modal>
}

export function CategoryEditor({ initial, editing, onSave, onClose }: { initial: Category; editing: boolean; onSave: (value: Category) => Promise<void>; onClose: () => void }) {
  const [category, setCategory] = useState(initial)
  const { busy, error, run } = useForm()
  const set = <K extends keyof Category,>(key: K, value: Category[K]) => setCategory(current => ({ ...current, [key]: value }))
  return <Modal title={editing ? 'Editar categoria' : 'Nova categoria'} close={onClose}>
    <form className="form-shell" onSubmit={event => {
      event.preventDefault()
      void run('save', async () => {
        if (!category.name.trim()) throw new Error('Introduz um nome para a categoria.')
        await onSave({ ...category, name: category.name.trim() })
      })
    }}>
      <div className="modal-body"><fieldset className="form-grid" disabled={!!busy}>
        <Field label="Nome"><input required value={category.name} maxLength={80} onChange={event => set('name', event.target.value)} /></Field>
        <Field label="Cor"><input type="color" value={category.color} onChange={event => set('color', event.target.value)} /></Field>
        <div className="full">
          <p className="control-label">Ícone</p>
          <div className="icon-options" aria-label="Ícone da categoria">{categoryIcons.map(icon => {
            const Icon = categoryGlyphs[icon]
            return <button key={icon} className="icon-button" type="button" aria-label={categoryIconLabels[icon]}
              title={categoryIconLabels[icon]} aria-pressed={category.icon === icon} onClick={() => set('icon', icon as CategoryIcon)}><Icon size={20} /></button>
          })}</div>
        </div>
      </fieldset></div>
      <div className="modal-foot">{error && <p role="alert" className="error">{error}</p>}
        <button type="button" className="button secondary" disabled={!!busy} onClick={onClose}>Cancelar</button>
        <button className="button primary" disabled={!!busy}>{busy ? 'A guardar…' : 'Guardar categoria'}</button>
      </div>
    </form>
  </Modal>
}
