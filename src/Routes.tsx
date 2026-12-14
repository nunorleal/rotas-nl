import { useMemo, useState, type ReactNode } from 'react'
import { CalendarDays, CheckCheck, Clock3, Copy, ExternalLink, FileDown, Heart, LayoutGrid, List, LocateFixed, MapPin, MapPinned, Pencil, Route as RouteIcon, Search, Share2, Sparkles, Trash2 } from 'lucide-react'
import { browserKey, compute, geocodeAddress, hasServerFunctions, routeKey, type Computed } from './google.ts'
import { MapPanel } from './MapPanel.tsx'
import { pointUrl, wazeUrl } from './links.ts'
import { currentOpenRoute, duration, formatDate, km, modes, normalize, openUrl, pointName, pointValue, statuses, type Category, type Coords, type NavigationPreferences, type Route, type Settings, type Status, type Trip } from './model.ts'
import { ActionMenu, ArchiveAction, ArchiveToggle, CategoryTag, Cover, Empty, NavigationLogo, PageTitle, StatusPicker } from './ui.tsx'

export type RouteActions = {
  view: (route: Route) => void
  edit: (route: Route) => void
  duplicate: (route: Route) => void
  favorite: (route: Route) => void
  setStatus: (route: Route, status: Status) => Promise<void>
  remove: (route: Route) => void
  archive: (route: Route) => void
  share: (route: Route) => void
  opened: (route: Route) => void
  calculate: (routes: Route[]) => Promise<void>
  export: (route: Route, ext: 'gpx' | 'kml') => void
}
export function OpenGoogle({ route, actions }: { route: Route; actions: RouteActions }) {
  const url = openUrl(route)
  return url ? <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => actions.opened(route)}
    onAuxClick={event => { if (event.button === 1) actions.opened(route) }}
    className="button google-maps google-button"><NavigationLogo service="google-maps" />Abrir no Google Maps</a>
    : <button type="button" disabled className="button secondary google-button" title="Adiciona um link original ou partida e destino com até três pontos de passagem.">
      <NavigationLogo service="google-maps" />Abrir no Google Maps</button>
}
export function RouteMenu({ route, actions }: { route: Route; actions: RouteActions }) {
  const options: { label: string; icon: ReactNode; act: () => void; disabled?: boolean }[] = [
    { label: 'Consultar detalhes', icon: <MapPinned size={16} />, act: () => actions.view(route) },
    { label: 'Duplicar', icon: <Copy size={16} />, act: () => actions.duplicate(route) },
    { label: 'Partilhar', icon: <Share2 size={16} />, act: () => actions.share(route), disabled: !openUrl(route) },
    { label: route.favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos', icon: <Heart size={16} />, act: () => actions.favorite(route) },
    { label: 'Marcar como realizado', icon: <CheckCheck size={16} />, act: () => void actions.setStatus(route, 'Realizado'), disabled: route.status === 'Realizado' },
    { label: 'Exportar GPX', icon: <FileDown size={16} />, act: () => actions.export(route, 'gpx') },
    { label: 'Exportar KML', icon: <FileDown size={16} />, act: () => actions.export(route, 'kml') },
  ]
  return <ActionMenu label={`Ações de ${route.name}`}>
    <button type="button" aria-label={`Editar trajeto ${route.name}`} onClick={() => actions.edit(route)}><Pencil size={16} /> Editar trajeto</button>
    {options.map(option => <button type="button" key={option.label} disabled={option.disabled} onClick={option.act}>
      {option.icon}{option.label}
    </button>)}
    <ArchiveAction archived={route.archived} onClick={() => actions.archive(route)} />
    <button type="button" className="danger-text" aria-label={`Eliminar trajeto ${route.name}`}
      onClick={() => actions.remove(route)}><Trash2 size={16} /> Eliminar trajeto</button>
  </ActionMenu>
}

export function LayoutToggle({ layout, onChange }: { layout: Settings['layout']; onChange: (value: Settings['layout']) => void }) {
  return <div className="segmented" aria-label="Modo de visualização">
    <button type="button" title="Cartões" aria-label="Cartões" aria-pressed={layout === 'cards'} onClick={() => onChange('cards')}><LayoutGrid size={17} /></button>
    <button type="button" title="Lista compacta" aria-label="Lista compacta" aria-pressed={layout === 'list'} onClick={() => onChange('list')}><List size={19} /></button>
  </div>
}
export function RouteCards({ routes, categories, layout, actions, mapsEnabled }: {
  routes: Route[]; categories: Category[]; layout: Settings['layout']; actions: RouteActions; mapsEnabled: boolean
}) {
  return <><div className={`route-collection collection-${layout}`}>{routes.map(route => {
    const category = categories.find(item => item.id === route.categoryId)
    const waze = wazeUrl(route.destination)
    const ownMap = layout === 'cards' && !route.cover &&
      (route.tracks.some(track => track.length > 1) || [route.origin, ...route.waypoints, route.destination].some(point => point.coords))
    return <article key={route.id} className="route-card">
      {ownMap ? <MapPanel routes={[route]} enabled={mapsEnabled}
        preview={{ label: `Ver ${route.name}`, open: () => actions.view(route) }} /> :
        <button className="cover-button" aria-label={`Ver ${route.name}`} onClick={() => actions.view(route)}>
          <Cover src={route.cover} />
        </button>}
      <div className="route-card-body">
        <div className="route-card-title">
          <button className="text-button route-name" onClick={() => actions.view(route)}>{route.name}</button>
          <button className={`icon-button favorite ${route.favorite ? 'is-favorite' : ''}`} type="button" aria-pressed={route.favorite}
            aria-label={route.favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'} onClick={() => actions.favorite(route)}><Heart size={18} /></button>
          <RouteMenu route={route} actions={actions} />
        </div>
        <p className="route-endpoints"><MapPin size={16} aria-hidden="true" />
          <span>{pointName(route.origin) || 'Partida'} · {pointName(route.destination) || 'Destino'}</span>
        </p>
        <div className="route-metrics">
          <span><RouteIcon size={15} />{km(route.distance)}</span><span><Clock3 size={15} />{duration(route.duration)}</span>
          <span><MapPin size={15} />{route.waypoints.length} {route.waypoints.length === 1 ? 'paragem' : 'passagens'}</span>
        </div>
        <div className="route-card-footer">
          <div className="route-tags"><CategoryTag category={category} />
            <StatusPicker status={route.status} label={`Estado do trajeto ${route.name}`} onChange={status => actions.setStatus(route, status)} />
          </div>
          <div className="route-card-navigation">
            <OpenGoogle route={route} actions={actions} />
            {waze ? <a className="button waze" href={waze} target="_blank" rel="noopener noreferrer"
              aria-label="Abrir no Waze" title="Navegar até ao destino no Waze" onClick={() => actions.opened(route)}
              onAuxClick={event => { if (event.button === 1) actions.opened(route) }}>
              <NavigationLogo service="waze" />Waze
            </a> : <button type="button" className="button secondary" disabled aria-label="Abrir no Waze"
              title="Indica o destino para navegar no Waze."><NavigationLogo service="waze" />Waze</button>}
          </div>
        </div>
      </div>
    </article>
  })}</div>
    {layout === 'cards' && routes.some(route => !route.cover && currentOpenRoute(route)) && <p className="route-collection-credit">
      <a href="https://openrouteservice.org/" target="_blank" rel="noopener noreferrer">© openrouteservice.org by HeiGIT</a>
      {' · '}<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">Map data © OpenStreetMap contributors</a>
    </p>}
  </>
}

type Filter = { category: string; trip: string; status: string }
export function RouteFilters({ filters, onChange, categories, trips }: {
  filters: Filter; onChange: (value: Filter) => void; categories: Category[]; trips: Trip[]
}) {
  return <>
    <select aria-label="Filtrar por categoria" value={filters.category} onChange={event => onChange({ ...filters, category: event.target.value })}>
      <option value="">Todas as categorias</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
    </select>
    <select aria-label="Filtrar por viagem" value={filters.trip} onChange={event => onChange({ ...filters, trip: event.target.value })}>
      <option value="">Todas as viagens</option>{trips.map(trip => <option key={trip.id} value={trip.id}>{trip.name}</option>)}
    </select>
    <select aria-label="Filtrar por estado" value={filters.status} onChange={event => onChange({ ...filters, status: event.target.value })}>
      <option value="">Todos os estados</option>{statuses.map(status => <option key={status}>{status}</option>)}
    </select>
  </>
}
export const emptyFilters: Filter = { category: '', trip: '', status: '' }
export function passesFilters(route: Route, filters: Filter) {
  return (!filters.category || route.categoryId === filters.category) && (!filters.trip || route.tripId === filters.trip) &&
    (!filters.status || route.status === filters.status)
}

export function RouteLibrary({ routes, categories, trips, favorites, layout, onLayout, actions, onCsv, mapsEnabled }: {
  routes: Route[]; categories: Category[]; trips: Trip[]; favorites: boolean; layout: Settings['layout']; mapsEnabled: boolean
  onLayout: (value: Settings['layout']) => void; actions: RouteActions; onCsv: (routes: Route[]) => void
}) {
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(emptyFilters)
  const [sort, setSort] = useState('recent')
  const [showArchive, setShowArchive] = useState(false)
  const collection = favorites ? routes.filter(route => route.favorite) : routes
  const available = collection.filter(route => !!route.archived === showArchive)
  const q = normalize(search.trim())
  const filtered = available.filter(route =>
    passesFilters(route, filters) && (!q || [
      route.name, route.origin.label, route.destination.label, route.notes, route.description,
      categories.find(item => item.id === route.categoryId)?.name ?? '',
      trips.find(item => item.id === route.tripId)?.name ?? '', ...route.waypoints.map(point => point.label),
    ].some(value => normalize(value).includes(q))))
    .sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'pt-PT')
      if (sort === 'distance') return (b.distance ?? -1) - (a.distance ?? -1)
      if (sort === 'duration') return (b.duration ?? -1) - (a.duration ?? -1)
      if (sort === 'used') return (b.lastOpened ?? '').localeCompare(a.lastOpened ?? '')
      return b.createdAt.localeCompare(a.createdAt)
    })
  return <>
    <PageTitle title={favorites ? 'Favoritos' : 'Trajetos'} detail={favorites ? 'Os percursos que queres ter sempre à mão.' : 'Consulta e organiza os percursos que guardaste.'}
      actions={<>
        {(showArchive || collection.some(route => route.archived)) && <ArchiveToggle showing={showArchive} toggle={() => setShowArchive(!showArchive)} />}
        {filtered.length > 0 && <button className="button secondary" onClick={() => onCsv(filtered)}><FileDown size={17} /> Exportar CSV</button>}
      </>} />
    <div className="panel library-toolbar">
      <div className="search-box"><Search size={18} /><input type="search" placeholder="Pesquisar trajetos…" aria-label="Pesquisar trajetos" value={search}
        onChange={event => setSearch(event.target.value)} /></div>
      <div className="filters">
        <RouteFilters filters={filters} onChange={setFilters} categories={categories} trips={trips} />
        <select aria-label="Ordenar trajetos" value={sort} onChange={event => setSort(event.target.value)}>
          <option value="recent">Mais recentes</option><option value="name">Nome</option><option value="distance">Distância</option>
          <option value="duration">Duração</option><option value="used">Última utilização</option>
        </select>
      </div>
      <LayoutToggle layout={layout} onChange={onLayout} />
    </div>
    {filtered.length ? <><p className="results-count" role="status">{filtered.length} {filtered.length === 1 ? 'trajeto' : 'trajetos'}</p>
      <RouteCards routes={filtered} categories={categories} layout={layout} actions={actions} mapsEnabled={mapsEnabled} /></> :
      <div className="panel"><Empty title={available.length ? 'Nenhum resultado' : showArchive ? 'Sem trajetos arquivados' : favorites ? 'Sem favoritos' : 'Ainda não tens trajetos'}
        icon={favorites ? <Heart size={24} /> : undefined}
        text={available.length ? 'Experimenta outra pesquisa ou ajusta os filtros.' : showArchive ? undefined : favorites ? 'Marca os teus trajetos preferidos com um coração.' : 'Guarda um percurso do Google Maps ou introduz os dados manualmente.'}
        /></div>}
  </>
}

export function RouteDetail({ route, category, trip, actions, token, mapsEnabled, updateNavigation }: {
  route: Route; category?: Category; trip?: Trip; actions: RouteActions; token?: string; mapsEnabled: boolean
  updateNavigation: (route: Route) => Promise<void>
}) {
  const [computed, setComputed] = useState<{ key: string; value: Computed }>()
  const [showComputed, setShowComputed] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [located, setLocated] = useState<{ id: string; label: string; coords: Coords }>()
  const [locating, setLocating] = useState('')
  const [locationError, setLocationError] = useState('')
  const [navigationChange, setNavigationChange] = useState<Partial<NavigationPreferences>>()
  const [navigationError, setNavigationError] = useState('')
  const preferences = { ...route, ...navigationChange }
  const motorized = preferences.mode === 'driving' || preferences.mode === 'two-wheeler'
  async function changeNavigation(change: Partial<NavigationPreferences>) {
    setNavigationChange(change)
    setNavigationError('')
    try {
      await updateNavigation({ ...route, ...change })
      setShowComputed(false)
    } catch (reason) {
      setNavigationError(reason instanceof Error ? reason.message : 'Não foi possível recalcular o percurso.')
    } finally { setNavigationChange(undefined) }
  }
  const result = computed?.key === routeKey(route) && showComputed && mapsEnabled ? computed.value : undefined
  const routes = useMemo(() => [route], [route])
  const points = [route.origin, ...route.waypoints, route.destination]
  const activeLocation = mapsEnabled && !result && located && points.some(point => point.id === located.id && point.label === located.label) ?
    { ...located.coords, label: located.label } : undefined
  const source = result ? 'Percurso recalculado pela Google · apenas nesta sessão' :
    currentOpenRoute(route) ? 'Traçado calculado pelo openrouteservice' :
    route.tracks.length ? 'Traçado original do ficheiro importado' : route.originalUrl ? 'Link original do Google Maps · pré-visualização dos pontos guardados' : 'Pontos introduzidos manualmente'
  return <>
    <PageTitle title={route.name} detail={source} actions={<>
      <OpenGoogle route={route} actions={actions} />
      <RouteMenu route={route} actions={actions} />
    </>} />
    <div className="detail-layout">
      <section className="detail-map">
        <MapPanel routes={routes} calculated={result} located={activeLocation} enabled={mapsEnabled} onCalculate={actions.calculate} autoCalculate />
        {!result && !activeLocation && !points.some(point => point.coords) && !route.tracks.some(track => track.length > 1) &&
          <div className="map-calculate">
            <button className="button secondary" onClick={() => actions.edit(route)}><MapPin size={17} /> Preencher pré-visualização</button>
            <p className="form-hint">Importa as coordenadas do endereço completo ou introduz as coordenadas dos pontos.</p>
          </div>}
        {mapsEnabled && hasServerFunctions && <div className="map-calculate">
          <button className="button secondary" disabled={pending || !pointValue(route.origin) || !pointValue(route.destination)}
            onClick={async () => {
              if (computed?.key === routeKey(route)) { setShowComputed(!showComputed); return }
              if (!token) { setError('Inicia sessão nas Definições para usar o cálculo Google.'); return }
              setPending(true); setError('')
              try { setComputed({ key: routeKey(route), value: await compute(route, token) }); setShowComputed(true) }
              catch (error) { setError((error as Error).message) }
              finally { setPending(false) }
            }}><Sparkles size={17} />{pending ? 'A calcular…' : result ? 'Mostrar pontos guardados' : computed?.key === routeKey(route) ? 'Mostrar cálculo Google' : 'Calcular com a Google'}</button>
          {result && <span>{km(result.km)} · {duration(result.min)}</span>}
          {error && <p role="alert" className="error">{error}</p>}
        </div>}
      </section>
      <section className="panel itinerary">
        <h2>Pontos do percurso</h2>
        <ol>{points.map((point, index) => {
          const first = index === 0, last = index === points.length - 1
          const leg = result?.legs[index]
          const pointQuery = pointValue(point)
          return <li key={point.id}>
            <span className={`point-marker ${first ? 'start' : last ? 'finish' : ''}`}>{first ? 'P' : last ? 'D' : index}</span>
            <div><span>{first ? 'Partida' : last ? 'Destino' : `Ponto ${index}`}</span>
              {pointQuery ? <a href={pointUrl(pointQuery)} rel="noopener noreferrer" target="_blank">{point.label || pointQuery} <ExternalLink size={13} /></a> : <strong>Por indicar</strong>}
              {!last && (leg || point.km !== undefined || point.min !== undefined) && <small>{km(leg?.km ?? point.km)} · {duration(leg?.min ?? point.min)} até ao próximo</small>}
              {mapsEnabled && browserKey && hasServerFunctions && point.label && !point.coords && !result && <button className="text-button locate-point"
                disabled={!!locating} onClick={async () => {
                  if (located?.id === point.id && located.label === point.label) { setLocated(undefined); return }
                  if (!token) { setLocationError('Inicia sessão nas Definições para localizar endereços.'); return }
                  setLocating(point.id); setLocationError('')
                  try { setLocated({ id: point.id, label: point.label, coords: await geocodeAddress(point.label, token) }) }
                  catch (error) { setLocationError((error as Error).message) }
                  finally { setLocating('') }
                }}><LocateFixed size={14} />{locating === point.id ? 'A localizar…' : activeLocation && located?.id === point.id ? 'Ocultar localização' : 'Localizar no mapa'}</button>}
            </div>
          </li>
        })}</ol>
        {locationError && <p className="error" role="alert">{locationError}</p>}
      </section>
    </div>
    <div className="panel details-panel">
      <div className="route-tags"><CategoryTag category={category} />
        <StatusPicker status={route.status} label={`Estado do trajeto ${route.name}`} onChange={status => actions.setStatus(route, status)} />
        {trip && <span className="tag category-tag">{trip.name}</span>}
      </div>
      <div className="facts">
        <div><RouteIcon size={17} /><span>Distância guardada</span><strong>{km(route.distance)}</strong></div>
        <div><Clock3 size={17} /><span>Duração estimada</span><strong>{duration(route.duration)}</strong></div>
        <div><Clock3 size={17} /><span>Tempo para paragens</span><strong>{duration(route.stops)}</strong></div>
        <div><CalendarDays size={17} /><span>Data de criação</span><strong>{formatDate(route.createdAt)}</strong></div>
        <div><CalendarDays size={17} /><span>Data prevista</span><strong>{formatDate(route.planned)}</strong></div>
        <div><CheckCheck size={17} /><span>Realização</span><strong>{formatDate(route.completed)}</strong></div>
      </div>
      {route.description && <section><h2>Descrição</h2><p>{route.description}</p></section>}
      {route.notes && <section><h2>Notas pessoais</h2><p>{route.notes}</p></section>}
      <section className="navigation-preferences">
        <h2>Preferências de navegação</h2>
        <fieldset disabled={!!navigationChange}>
          <div className="actions" role="group" aria-label="Transporte">
            {(['driving', 'two-wheeler', 'bicycling', 'walking'] as const).map(mode =>
              <button type="button" className="button secondary small" key={mode} aria-pressed={preferences.mode === mode}
                onClick={() => { if (mode !== route.mode) void changeNavigation({ mode }) }}>{modes[mode]}</button>)}
            {route.mode === 'transit' && <button type="button" className="button secondary small" aria-pressed="true" disabled>{modes.transit}</button>}
          </div>
          <div className="actions" role="group" aria-label="Critério do percurso">
            <button type="button" className="button secondary small" aria-pressed={!preferences.roadPreference} disabled={preferences.mode === 'transit'}
              onClick={() => { if (route.roadPreference) void changeNavigation({ roadPreference: undefined }) }}>Recomendado</button>
            <button type="button" className="button secondary small" aria-pressed={preferences.roadPreference === 'shortest'} disabled={preferences.mode === 'transit'}
              onClick={() => { if (!route.roadPreference) void changeNavigation({ roadPreference: 'shortest' }) }}>Mais curto</button>
          </div>
          <div className="actions" role="group" aria-label="Vias a evitar">
            <button type="button" className="button secondary small" aria-pressed={motorized && preferences.tolls} disabled={!motorized}
              onClick={() => void changeNavigation({ tolls: !route.tolls })}>Evitar portagens</button>
            <button type="button" className="button secondary small" aria-pressed={motorized && preferences.highways} disabled={!motorized}
              onClick={() => void changeNavigation({ highways: !route.highways })}>Evitar autoestradas</button>
            <button type="button" className="button secondary small" aria-pressed={preferences.mode !== 'transit' && preferences.ferries} disabled={preferences.mode === 'transit'}
              onClick={() => void changeNavigation({ ferries: !route.ferries })}>Evitar ferries</button>
          </div>
        </fieldset>
        <div role="status">{navigationChange && 'A recalcular o percurso…'}</div>
        {navigationError && <p className="error" role="alert">{navigationError}</p>}
        {route.scenic && <p>Estradas panorâmicas definidas pelos pontos de passagem.</p>}
      </section>
      {!openUrl(route) && <p className="form-hint">Guarda um link original ou indica partida e destino com até três pontos de passagem para abrir o percurso no Google Maps.</p>}
    </div>
  </>
}
