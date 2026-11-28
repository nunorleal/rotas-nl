import { useState } from 'react'
import { Activity, ChartColumnIncreasing, Clock3, Flag, Route as RouteIcon } from 'lucide-react'
import { duration, km, sum, totals, type Category, type Route, type Trip } from './model.ts'
import { emptyFilters, passesFilters, RouteFilters } from './Routes.tsx'
import { Empty, Field, PageTitle } from './ui.tsx'

type Bar = { label: string; distance: number; extra?: string; id?: string }
function Chart({ title, rows }: { title: string; rows: Bar[] }) {
  const [selected, setSelected] = useState<string>()
  const max = Math.max(1, ...rows.map(row => row.distance))
  const current = rows.find(row => (row.id ?? row.label) === selected)
  return <section className="panel chart">
    <h2>{title}</h2>
    {rows.length ? <>
      <div className="bars">{rows.map(row => <button type="button" className="bar-row" key={row.id ?? row.label} aria-label={row.label + ', ' + km(row.distance)}
        aria-pressed={selected === (row.id ?? row.label)} onClick={() => setSelected(current => current === (row.id ?? row.label) ? undefined : (row.id ?? row.label))}>
        <span className="bar-label">{row.label}</span>
        <span className="bar-track"><span style={{ width: row.distance / max * 100 + '%' }} /></span>
        <strong>{km(row.distance)}</strong>
      </button>)}</div>
      {current && <p className="chart-selection" role="status">{current.label} · {km(current.distance)}{current.extra ? ' · ' + current.extra : ''}</p>}
    </> : <p className="chart-empty">Sem distâncias registadas para este período.</p>}
  </section>
}
export function Statistics({ routes, categories, trips }: { routes: Route[]; categories: Category[]; trips: Trip[] }) {
  const [filters, setFilters] = useState(emptyFilters)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const routeDate = (route: Route) => route.completed || route.planned || route.createdAt.slice(0, 10)
  const filtered = routes.filter(route => passesFilters(route, filters) && (!start || routeDate(route) >= start) && (!end || routeDate(route) <= end))
  const measured = filtered.filter(route => route.distance !== undefined)
  const longest = measured.reduce<Route | undefined>((record, route) => !record || route.distance! > record.distance! ? route : record, undefined)
  const total = totals(filtered)
  const doneTrips = trips.filter(trip => trip.status === 'Realizado' && (!filters.trip || trip.id === filters.trip) &&
    (!filters.status || filters.status === 'Realizado') && (!filters.category || filtered.some(route => route.tripId === trip.id)) &&
    (!start || (trip.end || trip.start || trip.createdAt.slice(0, 10)) >= start) &&
    (!end || (trip.end || trip.start || trip.createdAt.slice(0, 10)) <= end))
  const monthly = new Intl.DateTimeFormat('pt-PT', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  function group(key: (route: Route) => string, title: (key: string) => string = key => key) {
    const buckets = new Map<string, { distance: number; count: number }>()
    for (const route of measured) {
      const label = key(route)
      const previous = buckets.get(label) ?? { distance: 0, count: 0 }
      buckets.set(label, { distance: previous.distance + route.distance!, count: previous.count + 1 })
    }
    return [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b, 'pt-PT'))
      .map(([label, value]) => ({ id: label, label: title(label), distance: value.distance, extra: value.count + (value.count === 1 ? ' trajeto' : ' trajetos') }))
  }
  return <>
    <PageTitle title="Estatísticas" detail="Acompanha as distâncias e o tempo dos teus percursos." />
    <div className="panel stats-filter">
      <Field label="De"><input type="date" value={start} max={end || undefined} onChange={event => setStart(event.target.value)} /></Field>
      <Field label="Até"><input type="date" value={end} min={start || undefined} onChange={event => setEnd(event.target.value)} /></Field>
      <div className="filters"><RouteFilters filters={filters} onChange={setFilters} categories={categories} trips={trips} /></div>
    </div>
    <div className="stats-summary">
      {[
        ['Distância média', measured.length ? km(sum(measured, 'distance') / measured.length) : '—', <Activity size={20} />, 'teal'],
        ['Trajeto mais longo', longest ? km(longest.distance) + ' · ' + longest.name : '—', <RouteIcon size={20} />, 'blue'],
        ['Viagens realizadas', doneTrips.length, <Flag size={20} />, 'green'],
        ['Tempo total', duration(total.time), <Clock3 size={20} />, 'lavender'],
      ].map(([label, value, icon, tone]) => <div className="panel summary-card" key={String(label)}>
        <span className={`stat-icon tone-${tone}`}>{icon}</span><strong>{value}</strong><span className="stat-label">{label}</span>
      </div>)}
    </div>
    {filtered.length ? <div className="chart-grid">
      <Chart title="Planeado e realizado" rows={[{ label: 'Planeado', distance: total.planned }, { label: 'Realizado', distance: total.completed }]} />
      <Chart title="Quilómetros por mês" rows={group(route => routeDate(route).slice(0, 7), key => monthly.format(new Date(key + '-01T00:00:00Z')))} />
      <Chart title="Quilómetros por ano" rows={group(route => routeDate(route).slice(0, 4))} />
      <Chart title="Quilómetros por categoria" rows={group(route => route.categoryId, key => categories.find(item => item.id === key)?.name ?? 'Sem categoria')} />
      <Chart title="Quilómetros por viagem" rows={group(route => route.tripId, key => trips.find(item => item.id === key)?.name ?? 'Sem viagem')} />
    </div> : <div className="panel"><Empty icon={<ChartColumnIncreasing size={26} />} title="Sem trajetos neste período"
      text="As estatísticas aparecem à medida que guardas distâncias e tempos." /></div>}
  </>
}
