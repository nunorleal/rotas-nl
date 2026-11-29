import { Activity, ArrowUpRight, CalendarDays, Clock3, Flag, Heart, Luggage, Map, MapPinned, Plus, Route as RouteIcon } from 'lucide-react'
import { duration, formatDate, km, today, totals, type Category, type Route, type Settings, type Status, type Trip } from './model.ts'
import { LayoutToggle, RouteCards, type RouteActions } from './Routes.tsx'
import { Empty, StatusPicker } from './ui.tsx'

export function Dashboard({ routes, trips, categories, layout, onLayout, actions, add, openTrips, openRoutes, openFavorites, openTrip, addTrip, setTripStatus, mapsEnabled }: {
  routes: Route[]; trips: Trip[]; categories: Category[]; layout: Settings['layout']; onLayout: (value: Settings['layout']) => void
  actions: RouteActions; add: () => void; openTrips: () => void; openRoutes: () => void; openFavorites: () => void
  openTrip: (trip: Trip) => void; addTrip: () => void; mapsEnabled: boolean
  setTripStatus: (trip: Trip, status: Status) => Promise<void>
}) {
  const { planned, completed, time } = totals(routes)
  const recent = [...routes].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4)
  const next = trips.filter(trip => trip.start >= today() && trip.status !== 'Realizado').sort((a, b) => a.start.localeCompare(b.start)).slice(0, 4)
  const favorites = routes.filter(route => route.favorite).slice(0, 4)
  const metrics = [
    { label: 'Trajetos guardados', value: routes.length, icon: RouteIcon, tone: 'teal', act: openRoutes },
    { label: 'Viagens', value: trips.length, icon: Luggage, tone: 'blue', act: openTrips },
    { label: 'Distância planeada', value: km(planned), icon: Map, tone: 'gold' },
    { label: 'Distância realizada', value: km(completed), icon: Flag, tone: 'green' },
    { label: 'Tempo de viagem', value: duration(time), icon: Clock3, tone: 'lavender' },
  ]
  return <>
    <section className="hero">
      <div className="hero-content">
        <p className="hero-kicker"><span><MapPinned size={16} /></span> A TUA BIBLIOTECA DE VIAGENS</p>
        <h1>Para onde vamos<br className="hero-break" /> a seguir?</h1>
        <p>Guarda os teus percursos do Google Maps e reúne-os em roteiros de viagem.</p>
      </div>
      <button className="button hero-button" onClick={add}><Plus size={20} /> Adicionar trajeto</button>
    </section>
    <section className="dashboard-overview" aria-labelledby="overview-title">
      <div className="section-line"><h2 id="overview-title">Visão geral</h2><div className="summary-label"><Activity size={15} /> Toda a atividade</div></div>
      <div className="summary-grid">{metrics.map(({ label, value, icon: Icon, tone, act }) => {
        const content = <><span className={`stat-icon tone-${tone}`}><Icon size={20} /></span><strong>{value}</strong><span className="stat-label">{label}</span></>
        return act ? <button className="summary-card panel" key={label} onClick={act}>{content}</button> : <div className="summary-card panel" key={label}>{content}</div>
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
            text="Cola um link do Google Maps para guardar o teu primeiro percurso."
            action="Adicionar trajeto" onAction={add} /></div>}
      </section>
      <section className="dashboard-next">
        <div className="section-line"><h2>Próximas viagens</h2><button className="text-button see-all" onClick={openTrips}>Ver todas <ArrowUpRight size={15} /></button></div>
        <div className="panel">{next.length ? <ul className="trip-next">{next.map(trip => <li key={trip.id}>
          <span className="stat-icon tone-gold"><CalendarDays size={18} /></span>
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
