import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { ArrowLeft, ChartColumnIncreasing, ChevronRight, CircleHelp, Cloud, CloudOff, Ellipsis, Heart, House, Luggage, Map, MapPinned, PanelLeftClose, PanelLeftOpen, Plus, Route as RouteIcon, Settings2, X } from 'lucide-react'
import { Dashboard } from './Dashboard.tsx'
import { CategoryEditor, RouteEditor, TripEditor } from './Editors.tsx'
import { MapPanel } from './MapPanel.tsx'
import { OpenGoogle, RouteDetail, RouteLibrary, type RouteActions } from './Routes.tsx'
import { SavedPoints, savedPointName } from './SavedPoints.tsx'
import { SettingsPage } from './SettingsPage.tsx'
import { Statistics } from './Statistics.tsx'
import { TripDetail, TripLibrary } from './Trips.tsx'
import { AppVersion, ConfirmDeletion, Empty, PageTitle } from './ui.tsx'
import { cloud, useLibrary } from './useLibrary.ts'
import { active, categoriesFor, createEntity, defaultSettings, duplicateRoute, kinds, newRoute, newTrip, normalize, openUrl, recoverLinkCoordinates, today, withOpenRoute,
  type Category, type Route, type SavedPoint, type Settings, type Status, type Trip } from './model.ts'
import { download, exportCsv, exportRoute, importGeo, readBackup } from './transfer.ts'
import { calculateOpenRoute, needsRoadCalculation, openRouteKey, saveOpenRouteKey } from './openrouteservice.ts'
import type { RecoverableKind } from './storage.ts'

const navigation = [
  { key: 'inicio', label: 'Início', icon: House },
  { key: 'pontos', label: 'Pontos', icon: MapPinned },
  { key: 'trajetos', label: 'Trajetos', icon: RouteIcon },
  { key: 'viagens', label: 'Viagens', icon: Luggage },
  { key: 'favoritos', label: 'Favoritos', icon: Heart },
  { key: 'mapa', label: 'Mapa', icon: Map },
  { key: 'estatisticas', label: 'Estatísticas', icon: ChartColumnIncreasing },
  { key: 'definicoes', label: 'Definições', icon: Settings2 },
] as const
const mobilePrimary = navigation.slice(0, 4)
const mobileMore = navigation.slice(4)
type Page = typeof navigation[number]['key']
type Editor = { kind: 'route'; value: Route; editing: boolean } | { kind: 'trip'; value: Trip; editing: boolean } |
  { kind: 'category'; value: Category; editing: boolean }
const cachedAccountKey = 'rotas-nl-active-account'
const appIcon = import.meta.env.BASE_URL + 'icon-192.png?v=1.66'

function readCachedAccount() {
  try { return cloud ? localStorage.getItem(cachedAccountKey) ?? undefined : undefined }
  catch { return undefined }
}

function readPage(): { page: Page; id?: string; accessLinkError?: string } {
  if (cloud) {
    const hash = new URLSearchParams(location.hash.slice(1))
    const params = hash.has('error_code') || hash.has('error') ? hash : new URLSearchParams(location.search)
    if (params.has('error_code') || params.has('error')) {
      return {
        page: 'definicoes',
        accessLinkError: params.get('error_code') === 'otp_expired'
          ? 'Este link de acesso expirou ou já foi utilizado. Pede um novo e abre-o neste dispositivo.'
          : 'Não foi possível iniciar sessão com este link. Pede um novo link de acesso.',
      }
    }
  }
  const [key, id] = location.hash.slice(1).split('/')
  return { page: navigation.find(entry => entry.key === key)?.key ?? 'inicio', id }
}

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [account, setAccount] = useState(readCachedAccount)
  const [checking, setChecking] = useState(!!cloud && navigator.onLine)
  useEffect(() => {
    if (!cloud) return
    const client = cloud
    let alive = true
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (!alive) return
      setSession(session)
      setChecking(false)
      if (session?.user.id) {
        setAccount(session.user.id)
        try { localStorage.setItem(cachedAccountKey, session.user.id) } catch { /* Session remains usable. */ }
      } else if (event === 'SIGNED_OUT') {
        setAccount(undefined)
        try { localStorage.removeItem(cachedAccountKey) } catch { /* Sign-out still closes the library. */ }
      }
    })
    const reconnect = () => { void client.auth.getSession().catch(() => undefined) }
    window.addEventListener('online', reconnect)
    return () => { alive = false; data.subscription.unsubscribe(); window.removeEventListener('online', reconnect) }
  }, [])
  if (checking) return <div className="initial-load"><img src={appIcon} alt="" /><p role="status">A abrir Rotas NL…</p></div>
  const libraryAccount = session?.user.id ?? account
  const closeCachedLibrary = () => {
    setAccount(undefined)
    try { localStorage.removeItem(cachedAccountKey) } catch { /* The active library is already closed. */ }
  }
  return <LibraryApp key={libraryAccount ?? 'local'} session={session} account={libraryAccount} closeCachedLibrary={closeCachedLibrary} />
}

function LibraryApp({ session, account, closeCachedLibrary }: { session: Session | null; account?: string; closeCachedLibrary: () => void }) {
  const storage = useLibrary(account, !!session)
  const [location, setLocation] = useState(readPage)
  const [editor, setEditor] = useState<Editor>()
  const [deletion, setDeletion] = useState<{ title: string; description: string; confirm: () => Promise<void> }>()
  const [toast, setToast] = useState<{ message: string; error: boolean; undo?: { kind: RecoverableKind; id: string } }>()
  const [mapSelected, setMapSelected] = useState('')
  const mobileMenu = useRef<HTMLDetailsElement>(null)
  const [sidePreference, setSidePreference] = useState<boolean>()
  const [compactScreen, setCompactScreen] = useState(() => window.matchMedia('(max-width: 1100px)').matches)
  const sidebarCollapsed = sidePreference ?? compactScreen
  const { page, id, accessLinkError } = location
  const favoritePointsPage = page === 'favoritos' && id === 'pontos'
  const { library } = storage
  const routes = active(library.routes).map(recoverLinkCoordinates), trips = active(library.trips), categories = categoriesFor(library)
  const visibleRoutes = routes.filter(route => !route.archived)
  const visibleTrips = trips.filter(trip => !trip.archived)
  const savedPoints = active(library.saved_points)
  const settings = library.user_settings.find(value => value.id === defaultSettings.id && !value.deleted) ?? defaultSettings
  const route = routes.find(route => route.id === id)
  const trip = trips.find(trip => trip.id === id)
  const nav = navigation.find(entry => entry.key === page)!
  const mapsEnabled = settings.mapsEnabled

  useEffect(() => {
    const update = () => { setLocation(readPage()); window.scrollTo({ top: 0, behavior: 'instant' }) }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  useEffect(() => {
    if (!accessLinkError) return
    const url = new URL(window.location.href)
    for (const key of ['error', 'error_code', 'error_description']) url.searchParams.delete(key)
    url.hash = 'definicoes'
    window.history.replaceState(window.history.state, '', url)
  }, [location])
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1100px)')
    const update = () => setCompactScreen(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    const dismiss = (event: Event) => {
      const menu = mobileMenu.current
      if (menu?.open && !event.composedPath().includes(menu)) menu.open = false
    }
    document.addEventListener('pointerdown', dismiss, true)
    return () => document.removeEventListener('pointerdown', dismiss, true)
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme
    const system = window.matchMedia('(prefers-color-scheme: dark)')
    const color = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && system.matches)
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101214' : '#f5f3ef')
    }
    color()
    system.addEventListener('change', color)
    return () => system.removeEventListener('change', color)
  }, [settings.theme])
  useEffect(() => {
    if (!toast) return
    const time = window.setTimeout(() => setToast(undefined), toast.undo ? 15000 : toast.error ? 9500 : 5000)
    return () => window.clearTimeout(time)
  }, [toast])

  function notify(message: string, error = false) { setToast({ message, error }) }
  function go(section: Page, entity?: string) {
    const hash = '#' + section + (entity ? '/' + entity : '')
    if (window.location.hash !== hash) window.location.hash = hash
    else window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const persist = async (message: string, operation: Promise<unknown>) => {
    try { await operation; if (message) notify(message) }
    catch (error) { notify(error instanceof Error ? error.message : 'A alteração não pôde ser guardada.', true) }
  }
  const toggleArchive = (kind: Parameters<typeof storage.setArchived>[0], item: { id: string; archived?: boolean }) =>
    void persist(item.archived ? 'Retirado do arquivo.' : 'Movido para o arquivo.',
      storage.setArchived(kind, item.id, !item.archived))
  const setSettings = (patch: Partial<Settings>) => void persist('', storage.save({ kind: 'user_settings', value: { ...settings, ...patch } }))
  const savePoints = async (points: SavedPoint[], expected?: string, tripId?: string) => {
    if (expected !== undefined) await storage.saveChecked({ kind: 'saved_points', value: points[0] }, expected)
    else await storage.save(...points.map(point => ({
      kind: 'saved_points' as const, value: tripId ? { ...point, tripIds: [tripId] } : point,
    })))
    notify(points.length === 1 ? 'Ponto guardado.' : `${points.length} pontos guardados.`)
  }
  const onLayout = (layout: Settings['layout']) => setSettings({ layout })
  function addRoute(tripId = '') { setEditor({ kind: 'route', value: { ...newRoute(), tripId }, editing: false }) }
  const addTrip = () => setEditor({ kind: 'trip', value: newTrip(), editing: false })
  const routeActions: RouteActions = {
    view: route => go('trajetos', route.id),
    archive: route => toggleArchive('routes', route),
    edit: route => setEditor({ kind: 'route', value: route, editing: true }),
    duplicate: route => {
      setEditor({ kind: 'route', value: duplicateRoute(route), editing: false })
    },
    favorite: route => void persist(route.favorite ? 'Removido dos favoritos.' : 'Adicionado aos favoritos.',
      storage.patchRoute(route.id, { favorite: !route.favorite })),
    setStatus: (route, status) => persist(status === 'Realizado' ? 'Trajeto marcado como realizado.' : 'Estado do trajeto atualizado.',
      storage.patchRoute(route.id, status === 'Realizado' ? { status, completed: route.completed || today() } : { status })),
    remove: route => {
      setDeletion({
        title: 'Eliminar trajeto', description: `Queres eliminar «${route.name}» da biblioteca?`,
        confirm: async () => {
          await storage.removeItem('routes', route.id)
          if (id === route.id) go('trajetos')
          setToast({ message: 'Trajeto eliminado.', error: false, undo: { kind: 'routes', id: route.id } })
        },
      })
    },
    share: route => {
      const url = openUrl(route)
      if (!url) return
      void (async () => {
        try {
          if (navigator.share) await navigator.share({ title: route.name, url })
          else { await navigator.clipboard.writeText(url); notify('Link copiado.') }
        } catch (error) { if ((error as Error).name !== 'AbortError') notify('Não foi possível partilhar este link.', true) }
      })()
    },
    opened: route => void persist('', storage.touchRoute(route.id)),
    calculate: async routes => {
      const key = openRouteKey()
      if (!key) throw new Error('Guarda a chave do openrouteservice nas Definições.')
      for (const route of routes) {
        const estimate = await calculateOpenRoute(route, key)
        await storage.saveRoadEstimate(route.id, estimate)
      }
    },
    export: (route, ext) => {
      try { download(route.name + '.' + ext, exportRoute(route, ext), ext === 'gpx' ? 'application/gpx+xml' : 'application/vnd.google-earth.kml+xml') }
      catch (error) { notify((error as Error).message, true) }
    },
  }
  const onCsv = (selected: Route[]) => download('rotas-nl.csv', exportCsv(selected, { ...library, categories }), 'text/csv;charset=utf-8')
  const setTripStatus = (trip: Trip, status: Status) => {
    const value: Trip = { ...trip, status }
    return persist('Estado da viagem atualizado.', storage.saveChecked({ kind: 'trips', value }, trip.updatedAt))
  }
  const removeTrip = (trip: Trip) => {
    setDeletion({
      title: 'Eliminar viagem', description: `Queres eliminar «${trip.name}»? Os trajetos ficam na tua biblioteca.`,
      confirm: async () => {
        await storage.removeItem('trips', trip.id)
        if (id === trip.id) go('viagens')
        setToast({ message: 'Viagem eliminada.', error: false, undo: { kind: 'trips', id: trip.id } })
      },
    })
  }
  const removeCategory = (category: Category) => {
    setDeletion({
      title: 'Eliminar categoria', description: `Queres eliminar «${category.name}»? Os trajetos ficam na tua biblioteca.`,
      confirm: async () => {
        await storage.removeItem('categories', category.id)
        setToast({ message: 'Categoria eliminada.', error: false, undo: { kind: 'categories', id: category.id } })
      },
    })
  }
  const restoreBackup = async (file: File) => {
    const { library: source, openrouteserviceKey } = await readBackup(file)
    if (!window.confirm('Restaurar os registos da cópia? Os registos com o mesmo identificador serão substituídos.')) return
    const restoreKey = openrouteserviceKey && openrouteserviceKey !== openRouteKey() &&
      window.confirm(openRouteKey() ? 'Substituir também a chave do openrouteservice deste navegador pela chave da cópia?'
        : 'Guardar também neste navegador a chave do openrouteservice incluída na cópia?')
    await storage.save(...kinds.flatMap(kind => source[kind].map(value => ({ kind, value }))))
    if (restoreKey && openrouteserviceKey) {
      try {
        saveOpenRouteKey(openrouteserviceKey)
        notify('Cópia de segurança e chave do openrouteservice restauradas.')
      } catch { notify('A biblioteca foi restaurada. O navegador não conseguiu guardar a chave.', true) }
    } else notify('Cópia de segurança restaurada.')
  }
  const exportBackup = (includeKey: boolean) => {
    const openrouteserviceKey = includeKey ? openRouteKey() : ''
    download('rotas-nl-' + today() + (openrouteserviceKey ? '-com-chave' : '') + '.json',
      JSON.stringify({ app: 'Rotas NL', version: 1, exportedAt: new Date().toISOString(), library,
        ...(openrouteserviceKey ? { openrouteserviceKey } : {}) }, null, 2), 'application/json')
  }
  const importFile = async (file: File) => {
    const incoming = await importGeo(file)
    const key = (route: Route) => JSON.stringify([route.name, route.tracks,
      [route.origin, ...route.waypoints, route.destination].map(point => [point.label, point.coords])])
    const existing = new Set(routes.filter(route => route.source === 'file').map(key))
    const changes = incoming.filter(route => {
      const signature = key(route)
      if (existing.has(signature)) return false
      existing.add(signature)
      return true
    })
    if (!changes.length) { notify('Os trajetos deste ficheiro já estão guardados.'); return }
    await storage.save(...changes.map(value => ({ kind: 'routes' as const, value })))
    notify(changes.length === 1 ? 'Trajeto importado.' : `${changes.length} trajetos importados.`)
    go('trajetos')
  }

  let content: ReactNode
  if (!storage.ready) content = <div className="panel"><Empty title={storage.status === 'Armazenamento indisponível' ?
    'Armazenamento indisponível' : 'A carregar a biblioteca…'} /></div>
  else if (page === 'inicio') content = <Dashboard routes={visibleRoutes} trips={visibleTrips} categories={categories} layout={settings.layout} mapsEnabled={mapsEnabled}
    onLayout={onLayout} actions={routeActions} addTrip={addTrip} openRoutes={() => go('trajetos')}
    openTrips={() => go('viagens')} openFavorites={() => go('favoritos')} openTrip={trip => go('viagens', trip.id)} setTripStatus={setTripStatus} />
  else if (page === 'trajetos' && route) content = <RouteDetail key={route.id} route={route} actions={routeActions}
    updateNavigation={async draft => {
      const key = openRouteKey()
      if (!key) throw new Error('Guarda a chave do openrouteservice nas Definições para recalcular o percurso.')
      const estimate = await calculateOpenRoute(draft, key, draft.roadPreference ?? 'recommended')
      await storage.saveChecked({ kind: 'routes', value: withOpenRoute(draft, estimate, { replaceMetrics: true }) }, draft.updatedAt)
    }}
    category={categories.find(item => item.id === route.categoryId)} trip={trips.find(item => item.id === route.tripId)}
    token={session?.access_token} mapsEnabled={mapsEnabled} />
  else if (page === 'trajetos' || (page === 'favoritos' && !favoritePointsPage)) content = <RouteLibrary key={page} routes={routes} categories={categories}
    trips={trips} favorites={page === 'favoritos'} layout={settings.layout} mapsEnabled={mapsEnabled} onLayout={onLayout} actions={routeActions} onCsv={onCsv} />
  else if (page === 'viagens' && trip) content = <TripDetail key={trip.id} trip={trip} routes={routes} actions={routeActions} setStatus={setTripStatus}
    archive={() => toggleArchive('trips', trip)}
    importMap={async ({ routes, visits }) => {
      const count = await storage.addMapToTrip(trip.id, routes, visits)
      notify(count ? 'Mapa adicionado à viagem.' : 'Os trajetos e pontos deste mapa já estão na viagem.')
    }}
    savedPoints={savedPoints} savePoints={(points, expected) => savePoints(points, expected, trip.id)}
    setVisitPoints={async (pointIds, include) => {
      await storage.setVisitPoints(trip.id, pointIds, include)
      notify(include ? 'Pontos adicionados à viagem.' : 'Ponto retirado da viagem.')
    }}
    mapsEnabled={mapsEnabled} edit={() => setEditor({ kind: 'trip', value: trip, editing: true })}
    addExisting={async route => {
      await storage.addRouteToTrip(route.id, trip.id, route.tripId)
      notify('Trajeto adicionado à viagem.')
    }}
    remove={() => removeTrip(trip)} reorder={ordered => {
      const start = Date.now()
      void persist('Ordem atualizada.', storage.save(...ordered.map((value, index) => ({
        kind: 'routes' as const, value: { ...value, position: start + index - ordered.length },
      }))))
    }} />
  else if (page === 'viagens') content = <TripLibrary trips={trips} routes={routes} add={addTrip} view={trip => go('viagens', trip.id)} setStatus={setTripStatus}
    edit={trip => setEditor({ kind: 'trip', value: trip, editing: true })} remove={removeTrip} archive={trip => toggleArchive('trips', trip)}
    importMap={async ({ trip, routes, visits }) => {
      await storage.save({ kind: 'trips', value: trip },
        ...routes.map(value => ({ kind: 'routes' as const, value })),
        ...visits.map(value => ({ kind: 'saved_points' as const, value })))
      notify('Viagem importada do My Maps.')
      go('viagens', trip.id)
    }} />
  else if (page === 'estatisticas') content = <Statistics routes={routes} categories={categories} trips={trips} />
  else if (page === 'pontos' || favoritePointsPage) content = <SavedPoints key={page} points={savedPoints}
    folders={active(library.point_folders)} mapsEnabled={mapsEnabled} favoritesOnly={favoritePointsPage}
    favorite={point => void persist(point.favorite ? 'Ponto removido dos favoritos.' : 'Ponto adicionado aos favoritos.',
      storage.setPointFavorite(point.id, !point.favorite))}
    save={savePoints} archive={point => toggleArchive('saved_points', point)}
    saveFolder={storage.savePointFolder} movePoints={storage.movePoints}
    removeFolder={folder => setDeletion({
      title: 'Eliminar pasta', description: `Queres eliminar «${folder.name}»? Os pontos passam a aparecer em «Sem pasta».`,
      confirm: async () => {
        await storage.removeItem('point_folders', folder.id)
        setToast({ message: 'Pasta eliminada.', error: false, undo: { kind: 'point_folders', id: folder.id } })
      },
    })}
    remove={point => setDeletion({
      title: 'Eliminar ponto', description: `Queres eliminar «${savedPointName(point)}» da biblioteca?`,
      confirm: async () => {
        await storage.removeItem('saved_points', point.id)
        setToast({ message: 'Ponto eliminado.', error: false, undo: { kind: 'saved_points', id: point.id } })
      },
    })}
    createRoute={value => setEditor({ kind: 'route', editing: false, value })} />
  else if (page === 'mapa') {
    const selected = visibleRoutes.find(route => route.id === mapSelected)
    const mapRoutes = selected ? [selected] : visibleRoutes.filter(route => route.tracks.length ||
      [route.origin, ...route.waypoints, route.destination].some(point => point.coords))
    content = <>
      <PageTitle title="Mapa" detail="Explora os teus percursos com coordenadas ou traçados guardados." actions={selected &&
        <button className="button secondary" onClick={() => routeActions.view(selected)}>Consultar percurso</button>} />
      <div className="map-select panel"><label htmlFor="map-route">Trajeto</label>
        <select id="map-route" value={selected?.id ?? ''} onChange={event => setMapSelected(event.target.value)}>
          <option value="">Todos os trajetos</option>{visibleRoutes.map(route => <option key={route.id} value={route.id}>{route.name}</option>)}
        </select>{selected && <OpenGoogle route={selected} actions={routeActions} />}</div>
      <div className="overview-map"><MapPanel key={selected?.id ?? ''} routes={mapRoutes} enabled={mapsEnabled}
        onCalculate={selected ? routeActions.calculate : undefined} /></div>
    </>
  } else content = <SettingsPage settings={settings} onSettings={setSettings} session={session} cachedAccount={!!account}
    closeCachedLibrary={closeCachedLibrary} library={storage} categories={categories} accessLinkError={accessLinkError}
    addCategory={() => setEditor({ kind: 'category', value: { ...createEntity(), name: '', color: '#14806f', icon: 'pin' }, editing: false })}
    editCategory={category => setEditor({ kind: 'category', value: category, editing: true })} removeCategory={removeCategory} notify={notify}
    importFile={importFile} restoreBackup={restoreBackup} exportBackup={exportBackup} />

  const close = () => setEditor(undefined)
  const detailed = !!(route || trip)
  const undo = toast?.undo
  return <div className={`app-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${page === 'inicio' ? 'app-home' : ''}`}>
    <a href="#main" className="skip-link" onClick={event => { event.preventDefault(); document.getElementById('main')?.focus() }}>Saltar para o conteúdo</a>
    <aside className="sidebar">
      <div className="sidebar-heading">
        <a href="#inicio" className="brand" aria-label="Rotas NL, Início"><img src={appIcon} alt="" /><span><strong>Rotas NL</strong><AppVersion /></span></a>
        <button type="button" className="icon-button sidebar-toggle" aria-expanded={!sidebarCollapsed} aria-controls="main-navigation"
          aria-label={sidebarCollapsed ? 'Expandir menu' : 'Recolher menu'} onClick={() => setSidePreference(!sidebarCollapsed)}>
          {sidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>
      </div>
      <nav aria-label="Menu principal" className="side-nav" id="main-navigation">
        {navigation.map(item => <a key={item.key} href={'#' + item.key} aria-label={item.label} title={sidebarCollapsed ? item.label : undefined}
          aria-current={page === item.key ? 'page' : undefined}><item.icon size={19} /><span>{item.label}</span></a>)}
      </nav>
      <div className="sidebar-bottom">
        <a href="#definicoes" className="side-status" aria-label={`${account ? 'A tua conta' : 'Biblioteca local'} · ${storage.status}`}>
          <span className="status-symbol">{session ? <Cloud size={17} /> : <CloudOff size={17} />}</span>
          <span><strong>{account ? 'A tua conta' : 'Biblioteca local'}</strong><small>{storage.status}</small></span>
        </a>
      </div>
    </aside>
    <header className="topbar">
      <div className="header-location">
        <a className="mobile-brand" href="#inicio" aria-label="Rotas NL, Início"><img src={appIcon} alt="" /></a>
        {page === 'inicio' ? <h1>Início</h1> : <div className="breadcrumb"><span>Biblioteca</span><ChevronRight size={15} /><strong>{nav.label}</strong></div>}
      </div>
      <button className="button primary top-add" disabled={!storage.ready} onClick={() => addRoute(trip?.id)}><Plus size={19} /><span>Novo trajeto</span></button>
    </header>
    <main className="main" id="main" tabIndex={-1}>
      {detailed && <button className="text-button back" onClick={() => go(page)}><ArrowLeft size={17} /> Voltar a {nav.label.toLowerCase()}</button>}
      {page === 'favoritos' && <nav className="actions favorite-views" aria-label="Tipo de favoritos">
        <a className="button secondary" href="#favoritos" aria-current={favoritePointsPage ? undefined : 'page'}><RouteIcon size={17} /> Trajetos</a>
        <a className="button secondary" href="#favoritos/pontos" aria-current={favoritePointsPage ? 'page' : undefined}><MapPinned size={17} /> Pontos</a>
      </nav>}
      {content}
      {page === 'definicoes' && <div className="settings-version"><AppVersion /></div>}
    </main>
    <nav className="bottom-nav" aria-label="Menu principal">
      {mobilePrimary.map(item => <a key={item.key} href={'#' + item.key} aria-current={page === item.key ? 'page' : undefined}>
        <item.icon size={19} /><span>{item.label}</span></a>)}
      <details ref={mobileMenu} className="bottom-more" onKeyDown={event => {
        if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus() }
        if (event.key === 'Tab') {
          const menu = event.currentTarget
          requestAnimationFrame(() => { if (!menu.contains(document.activeElement)) menu.open = false })
        }
      }}>
        <summary data-active={mobileMore.some(item => item.key === page)}><Ellipsis size={19} /><span>Mais</span></summary>
        <div className="dropdown">{mobileMore.map(item => <a key={item.key} href={'#' + item.key}
          aria-current={page === item.key ? 'page' : undefined} onClick={event => { event.currentTarget.closest('details')!.open = false }}>
          <item.icon size={17} />{item.label}
        </a>)}</div>
      </details>
    </nav>
    {editor?.kind === 'route' && <RouteEditor key={editor.value.id} initial={editor.value} editing={editor.editing} categories={categories}
      trips={trips.filter(trip => !trip.archived || trip.id === editor.value.tripId)}
      token={session?.access_token} mapsEnabled={mapsEnabled} onClose={close} onSave={async value => {
        await storage.saveChecked({ kind: 'routes', value }, editor.editing ? editor.value.updatedAt : undefined)
        close(); notify(editor.editing ? 'Trajeto atualizado.' : 'Trajeto guardado.')
        if (navigator.onLine && openRouteKey() && needsRoadCalculation(value)) {
          void routeActions.calculate([value]).catch(() => {
            notify('Trajeto guardado. Podes voltar a tentar o cálculo por estrada no mapa.', true)
          })
        }
        if (!editor.editing && page !== 'inicio' && page !== 'viagens') go('trajetos', value.id)
      }} />}
    {editor?.kind === 'trip' && <TripEditor key={editor.value.id} initial={editor.value} editing={editor.editing} onClose={close} onSave={async value => {
      await storage.saveChecked({ kind: 'trips', value }, editor.editing ? editor.value.updatedAt : undefined)
      close(); go('viagens', value.id); notify(editor.editing ? 'Viagem atualizada.' : 'Viagem criada.')
    }} />}
    {editor?.kind === 'category' && <CategoryEditor key={editor.value.id} initial={editor.value} editing={editor.editing} onClose={close} onSave={async value => {
      if (categories.some(item => item.id !== value.id && normalize(item.name) === normalize(value.name))) throw new Error('Já existe uma categoria com esse nome.')
      await storage.saveChecked({ kind: 'categories', value }, editor.editing ? editor.value.updatedAt : undefined)
      close(); notify('Categoria guardada.')
    }} />}
    {deletion && <ConfirmDeletion title={deletion.title} description={deletion.description}
      onConfirm={deletion.confirm} close={() => setDeletion(undefined)} />}
    {toast && <div className={`toast ${toast.error ? 'toast-error' : ''}`} role={toast.error ? 'alert' : 'status'}>
      {toast.error ? <CircleHelp size={19} /> : <MapPinned size={19} />}<span>{toast.message}</span>
      {undo && <button type="button" className="button secondary small" onClick={() => {
        setToast(undefined)
        void persist('Eliminação desfeita.', storage.restoreItem(undo.kind, undo.id))
      }}>Desfazer</button>}
      <button className="icon-button" aria-label="Fechar mensagem" onClick={() => setToast(undefined)}><X size={16} /></button>
    </div>}
  </div>
}
