import { useState } from 'react'
import { ArrowUpRight, CalendarDays, Clock3, Heart, Image, Layers, Route as RouteIcon } from 'lucide-react'
import { MapPanel } from './MapPanel.tsx'
import { currentOpenRoute, duration, formatDate, km, pointName, sum, today, totals, type Category, type Route, type Settings, type Status, type Trip } from './model.ts'
import { LayoutToggle, RouteCards, type RouteActions } from './Routes.tsx'
import { Empty, StatusPicker } from './ui.tsx'

const homeViewKey = 'rotas-nl-home-view'

export function Dashboard({ routes, trips, categories, layout, onLayout, actions, openTrips, openRoutes, openFavorites, openTrip, addTrip, setTripStatus, mapsEnabled }: {
  routes: Route[]; trips: Trip[]; categories: Category[]; layout: Settings['layout']; onLayout: (value: Settings['layout']) => void
  actions: RouteActions; openTrips: () => void; openRoutes: () => void; openFavorites: () => void
  openTrip: (trip: Trip) => void; addTrip: () => void; mapsEnabled: boolean
  setTripStatus: (trip: Trip, status: Status) => Promise<void>
}) {
  const { planned, completed, time } = totals(routes)
  const ordered = [...routes].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const recent = ordered.slice(0, 4)
  const mapped = ordered.filter(route => currentOpenRoute(route) || route.tracks.some(track => track.length > 1) ||
    [route.origin, ...route.waypoints, route.destination].some(point => point.coords))
  const [homeView, setHomeView] = useState(() => {
    try { return localStorage.getItem(homeViewKey) === 'photo' ? 'photo' : '' }
    catch { return '' }
  })
  const showPhoto = homeView === 'photo'
  const selected = mapped.find(route => route.id === homeView)
  const endpoints = selected ? [pointName(selected.origin), pointName(selected.destination)].filter(Boolean).join(' → ') : ''
  const distance = selected ? selected.distance : routes.some(route => route.distance !== undefined) ? sum(routes, 'distance') : undefined
  const travelTime = selected ? selected.duration : routes.some(route => route.duration !== undefined) ? time : undefined
  const next = trips.filter(trip => trip.start >= today() && trip.status !== 'Realizado').sort((a, b) => a.start.localeCompare(b.start)).slice(0, 4)
  const favorites = routes.filter(route => route.favorite).slice(0, 4)
  const metrics = [
    { label: 'Trajetos guardados', value: routes.length, act: openRoutes },
    { label: 'Viagens', value: trips.length, act: openTrips },
    { label: 'Distância planeada', value: km(planned) },
    { label: 'Distância realizada', value: km(completed) },
    { label: 'Tempo de viagem', value: duration(time) },
  ]
  return <>
    <section className="home-cover" aria-label="Destaque do Início">
      <div className="home-view-picker">
        {showPhoto ? <Image size={16} aria-hidden="true" /> : <Layers size={16} aria-hidden="true" />}
        <select aria-label="Destaque do Início" value={showPhoto ? 'photo' : selected?.id ?? ''} onChange={event => {
          const value = event.target.value
          setHomeView(value)
          try { localStorage.setItem(homeViewKey, value === 'photo' ? 'photo' : 'map') }
          catch { /* A escolha continua ativa nesta sessão. */ }
        }}>
          <option value="photo">Mota na estrada</option>
          <option value="">Todos os trajetos</option>
          {mapped.map(route => <option key={route.id} value={route.id}>{route.name}</option>)}
        </select>
      </div>
      {showPhoto ? <div className="home-road-photo">
        <img src={import.meta.env.BASE_URL + 'estrada.jpg'} alt="Vista de uma mota numa estrada junto ao rio" />
      </div> : <MapPanel key={selected?.id ?? 'all'} routes={selected ? [selected] : mapped} enabled={mapsEnabled} home={{ details: routes.length > 0 &&
        <div className="home-map-details">
          {selected ? <>
            <StatusPicker status={selected.status} label={`Estado no mapa de ${selected.name}`} onChange={status => actions.setStatus(selected, status)} />
            <button type="button" className="text-button home-map-route" onClick={() => actions.view(selected)}>{selected.name}<ArrowUpRight size={15} /></button>
            {endpoints && <p>{endpoints}</p>}
          </> : <h2 className="home-map-route">{routes.length} {routes.length === 1 ? 'trajeto' : 'trajetos'}</h2>}
          <div className="route-metrics"><span><RouteIcon size={15} />{km(distance)}</span><span><Clock3 size={15} />{duration(travelTime)}</span></div>
        </div> }} />}
    </section>
    <section className="dashboard-overview" aria-label="Atividade">
      <div className="summary-grid">{metrics.map(({ label, value, act }) => {
        const content = <><strong>{value}</strong><span className="stat-label">{label}</span></>
        return act ? <button className="summary-card" key={label} onClick={act}>{content}</button> : <div className="summary-card" key={label}>{content}</div>
      })}</div>
    </section>

    <div className="dashboard-columns">
      <section className="dashboard-recent">
        <div className="section-line"><h2>Trajetos recentes</h2><div className="actions">
          <LayoutToggle layout={layout} onChange={onLayout} />
          <button className="text-button see-all" onClick={openRoutes}>Ver todos <ArrowUpRight size={15} /></button>
        </div></div>
        {recent.length ? <RouteCards routes={recent} categories={categories} layout={layout} actions={actions} mapsEnabled={mapsEnabled} /> :
          <div className="panel"><Empty title="Ainda não tens trajetos"
            text="Cola um link do Google Maps para guardar o teu primeiro percurso." /></div>}
      </section>
      <section className="dashboard-next">
        <div className="section-line"><h2>Próximas viagens</h2><button className="text-button see-all" onClick={openTrips}>Ver todas <ArrowUpRight size={15} /></button></div>
        <div>{next.length ? <ul className="trip-next">{next.map(trip => <li key={trip.id}>
          <time className="trip-date" dateTime={trip.start} aria-hidden="true"><strong>{Number(trip.start.slice(8, 10))}</strong>
            {new Intl.DateTimeFormat('pt-PT', { month: 'short', timeZone: 'UTC' }).format(new Date(trip.start + 'T00:00:00Z'))}
          </time>
          <button className="text-button" onClick={() => openTrip(trip)}><strong>{trip.name}</strong><small>{formatDate(trip.start)}</small></button>
          <StatusPicker status={trip.status} label={`Estado da viagem ${trip.name}`} onChange={status => setTripStatus(trip, status)} />
        </li>)}</ul> : <Empty icon={<CalendarDays size={24} />} title="Sem viagens marcadas"
          text="Adiciona uma viagem com data de início." action="Nova viagem" onAction={addTrip} />}</div>
      </section>
    </div>
    <section className="dashboard-favorites">
      <div className="section-line"><h2>Favoritos</h2><button className="text-button see-all" onClick={openFavorites}>Ver todos <ArrowUpRight size={15} /></button></div>
      {favorites.length ? <RouteCards routes={favorites} categories={categories} layout={layout} actions={actions} mapsEnabled={mapsEnabled} /> :
        <div className="panel"><Empty compact icon={<Heart size={22} />} title="Sem favoritos" text="Toca no coração de um trajeto para o guardar aqui." /></div>}
    </section>
  </>
}
