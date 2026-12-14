import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Archive, ArchiveRestore, Bike, BusFront, CarFront, Compass, Ellipsis, BriefcaseBusiness, Euro, Footprints, Gauge, MapPin, Flag, Motorbike, Palmtree, Route as RouteIcon, Ship, X, ImagePlus, Plus, MapPinned, Mountain, createLucideIcon, type LucideIcon } from 'lucide-react'
import { modes, statuses, type Category, type CategoryIcon, type NavigationPreferences, type Status } from './model.ts'
import { readPhoto } from './transfer.ts'
import { version } from '../package.json'
import googleMapsLogo from './assets/google-maps.png'
import wazeLogo from './assets/waze.webp'

export function NavigationLogo({ service }: { service: 'google-maps' | 'waze' }) {
  return <img className="navigation-logo" src={service === 'google-maps' ? googleMapsLogo : wazeLogo} width={24} height={24} alt="" />
}

function RouteOption({ label, icon, active, inactiveLabel, inactiveIcon, onClick, disabled }: {
  label: string; icon: LucideIcon; active: boolean; onClick?: () => void; disabled?: boolean
  inactiveLabel?: string; inactiveIcon?: LucideIcon
}) {
  const Icon = !active && inactiveIcon ? inactiveIcon : icon
  return <button type="button" className="button secondary route-option" title={active ? label : inactiveLabel ?? label} aria-label={label}
    aria-pressed={active} onClick={onClick} disabled={disabled}><Icon size={20} aria-hidden="true" /></button>
}

const transportOptions = [['driving', CarFront], ['two-wheeler', Motorbike], ['bicycling', Bike], ['walking', Footprints]] as const
const Motorway = createLucideIcon('motorway', [
  ['path', { key: 'carriageways', fill: 'currentColor', stroke: 'none',
    d: 'M9.6 2h1.6l-.8 8H8z M12.8 2h1.6l1.6 8h-2.4z M7.3 13h2.8l-.9 9H5z M13.9 13h2.8l2.3 9h-4.2z' }],
  ['path', { key: 'overpass', d: 'M3 11.5h18 M5.5 11.5v2 M18.5 11.5v2', strokeWidth: '1.8' }],
])

export function RoutePreferences({ value, onChange, disabled }: {
  value: NavigationPreferences; onChange: (change: Partial<NavigationPreferences>) => void; disabled?: boolean
}) {
  const motorized = value.mode === 'driving' || value.mode === 'two-wheeler'
  const transit = value.mode === 'transit'
  const TransportIcon = transportOptions.find(([mode]) => mode === value.mode)?.[1] ?? BusFront
  return <fieldset className="route-preferences" aria-label="Preferências de navegação" disabled={disabled}>
    <label className="button primary route-option route-transport" title={modes[value.mode]}>
      <TransportIcon size={20} aria-hidden="true" />
      <select aria-label="Transporte" value={value.mode} onChange={event => {
        const option = transportOptions.find(([mode]) => mode === event.target.value)
        if (option) onChange({ mode: option[0] })
      }}>
        {transit && <option value="transit" disabled>{modes.transit}</option>}
        {transportOptions.map(([mode]) => <option key={mode} value={mode}>{modes[mode]}</option>)}
      </select>
    </label>
    <div className="actions">
      <div className="actions" role="group" aria-label="Critério do percurso">
        <RouteOption label="Recomendado" icon={Gauge} inactiveLabel="Mais curto" inactiveIcon={RouteIcon}
          active={!value.roadPreference} disabled={transit}
          onClick={() => onChange({ roadPreference: value.roadPreference ? undefined : 'shortest' })} />
      </div>
      <div className="actions" role="group" aria-label="Vias permitidas">
        <RouteOption label="Com portagens" icon={Euro} inactiveLabel="Sem portagens"
          active={motorized && !value.tolls} disabled={!motorized} onClick={() => onChange({ tolls: !value.tolls })} />
        <RouteOption label="Com autoestradas" icon={Motorway} inactiveLabel="Sem autoestradas"
          active={motorized && !value.highways} disabled={!motorized} onClick={() => onChange({ highways: !value.highways })} />
        <RouteOption label="Com ferries" icon={Ship} inactiveLabel="Sem ferries"
          active={!transit && !value.ferries} disabled={transit} onClick={() => onChange({ ferries: !value.ferries })} />
      </div>
    </div>
  </fieldset>
}

export const categoryGlyphs = {
  bike: Bike, car: CarFront, palm: Palmtree, compass: Compass, briefcase: BriefcaseBusiness,
  cycle: Bike, foot: Footprints, pin: MapPin, flag: Flag,
}
export const categoryIconLabels: Record<CategoryIcon, string> = {
  bike: 'Mota', car: 'Carro', palm: 'Palmeira', compass: 'Bússola', briefcase: 'Mala',
  cycle: 'Bicicleta', foot: 'Pegadas', pin: 'Marcador', flag: 'Bandeira',
}

export function ArchiveToggle({ showing, toggle }: { showing: boolean; toggle: () => void }) {
  return <button type="button" className="button secondary" onClick={toggle}>
    <Archive size={16} />{showing ? 'Ver ativos' : 'Ver arquivo'}
  </button>
}

export function ArchiveAction({ archived, onClick }: { archived?: boolean; onClick: () => void }) {
  return <button type="button" onClick={onClick}>
    {archived ? <><ArchiveRestore size={16} /> Desarquivar</> : <><Archive size={16} /> Arquivar</>}
  </button>
}
export function Modal({ title, subtitle, children, close, wide = false }: {
  title: string; subtitle?: string; children: ReactNode; close: () => void; wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const node = ref.current
    node?.showModal()
    return () => { node?.close() }
  }, [])
  return <dialog ref={ref} className={`modal ${wide ? 'modal-wide' : ''}`} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="modal-head">
      <div><h2 id={id}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button className="icon-button" type="button" aria-label="Fechar" onClick={close}><X size={20} /></button>
    </div>
    {children}
  </dialog>
}

export function ActionMenu({ label, children }: { label: string; children: ReactNode }) {
  const menuRef = useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState({ above: false, height: 360, shift: 0 })
  useEffect(() => {
    if (!open) return
    const position = () => {
      const menu = menuRef.current
      if (!menu) return
      const { top, bottom, right } = menu.getBoundingClientRect()
      const footer = document.querySelector('.bottom-nav')?.getBoundingClientRect()
      const header = document.querySelector('.topbar')?.getBoundingClientRect()
      const below = (footer?.height ? footer.top : window.innerHeight) - bottom - 12
      const above = top - (header?.bottom ?? 0) - 12
      const opensAbove = below < 320 && above > below
      const shift = Math.max(0, Math.min(224, window.innerWidth - 24) + 12 - right)
      setPlacement({ above: opensAbove, height: Math.max(80, Math.min(360, opensAbove ? above : below)), shift })
    }
    const closeOutside = (event: Event) => {
      const menu = menuRef.current
      if (menu && !event.composedPath().includes(menu)) menu.open = false
    }
    position()
    document.addEventListener('pointerdown', closeOutside, true)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position)
    }
  }, [open])

  return <details ref={menuRef} className="route-menu" onToggle={event => setOpen(event.currentTarget.open)} onKeyDown={event => {
    if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus() }
    if (event.key === 'Tab') {
      const menu = event.currentTarget
      requestAnimationFrame(() => { if (!menu.contains(document.activeElement)) menu.open = false })
    }
  }}>
    <summary className="icon-button" aria-label={label}><Ellipsis size={20} /></summary>
    <div className={placement.above ? 'dropdown dropdown-above' : 'dropdown'} style={{ maxHeight: placement.height, right: -placement.shift }}
      onClick={event => {
        const action = (event.target as Element).closest('button:not(:disabled), a[href]')
        if (!action) return
        const menu = menuRef.current
        if (menu) { menu.open = false; menu.querySelector('summary')?.focus() }
      }}>{children}</div>
  </details>
}

export function ConfirmDeletion({ title, description, onConfirm, close }: {
  title: string; description: string; onConfirm: () => Promise<void>; close: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = () => { if (!busy) close() }
  return <Modal title={title} subtitle={description} close={cancel}>
    <div className="modal-foot">
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button secondary" autoFocus type="button" onClick={cancel} disabled={busy}>Cancelar</button>
      <button className="button destructive" type="button" disabled={busy} onClick={async () => {
        setBusy(true)
        setError('')
        try { await onConfirm(); close() }
        catch { setError('Não foi possível eliminar. Tenta novamente.'); setBusy(false) }
      }}>{busy ? 'A eliminar…' : 'Eliminar'}</button>
    </div>
  </Modal>
}

export function AppVersion() {
  const [major, release] = version.split('.')
  return <small className="app-version">Versão {major}.{release.padStart(2, '0')}</small>
}

export function Field({ label, children, wide = false, hint }: {
  label: string; children: ReactElement<{ id?: string; 'aria-describedby'?: string }>; wide?: boolean; hint?: string
}) {
  const id = useId()
  return <div className={`field ${wide ? 'full' : ''}`}>
    <label htmlFor={id}>{label}</label>
    {cloneElement(children, { id, 'aria-describedby': hint ? id + '-hint' : undefined })}
    {hint && <small id={id + '-hint'}>{hint}</small>}
  </div>
}

export function PhotoField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  return <div className="photo-field full">
    {value && <img src={value} alt="Pré-visualização da capa" />}
    <label className="button secondary upload"><ImagePlus size={17} /> {loading ? 'A preparar…' : value ? 'Alterar capa' : 'Adicionar capa'}
      <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" disabled={loading}
        onChange={async event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (!file) return
          setError('')
          setLoading(true)
          try { onChange(await readPhoto(file)) }
          catch (error) { setError((error as Error).message) }
          finally { setLoading(false) }
        }} />
    </label>
    {value && <button className="button ghost" type="button" onClick={() => onChange('')}>Remover capa</button>}
    {error && <p role="alert" className="error">{error}</p>}
  </div>
}

export function Empty({ icon, title, text, action, onAction, compact }: {
  icon?: ReactNode; title: string; text?: string; action?: string; onAction?: () => void; compact?: boolean
}) {
  return <div className={`empty ${compact ? 'empty-compact' : ''}`}>
    <div className="empty-icon">{icon ?? <MapPinned size={24} />}</div>
    <div><h3>{title}</h3>{text && <p>{text}</p>}</div>
    {action && <button className="button secondary" onClick={onAction}><Plus size={17} />{action}</button>}
  </div>
}

export function StatusPicker({ status, label, onChange }: {
  status: Status; label: string; onChange: (status: Status) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const color = { 'Por planear': 'neutral', Planeado: 'blue', 'Em curso': 'gold', Realizado: 'green' }[status]
  return <span className={`status-picker tag-${color}`}>
    <select className="tag" value={status} aria-label={label} disabled={busy} onChange={async event => {
      const next = event.currentTarget.value as Status
      setBusy(true)
      try { await onChange(next) } finally { setBusy(false) }
    }}>
      {statuses.map(status => <option key={status}>{status}</option>)}
    </select>
  </span>
}
export function CategoryTag({ category }: { category?: Category }) {
  if (!category) return null
  const Icon = categoryGlyphs[category.icon] ?? Flag
  return <span className="tag category-tag"><Icon size={13} style={{ color: category.color }} />{category.name}</span>
}

export function Cover({ src, kind = 'route' }: { src?: string; kind?: 'route' | 'trip' }) {
  return <div className={`cover cover-${kind}`}>{src ? <img src={src} alt="" loading="lazy" /> : <div className="cover-icon">
    {kind === 'trip' ? <Mountain size={29} /> : <MapPinned size={28} />}
  </div>}</div>
}

export function PageTitle({ title, detail, actions }: { title: string; detail?: string; actions?: ReactNode }) {
  return <div className="page-title">
    <div><h1>{title}</h1>{detail && <p>{detail}</p>}</div>
    {actions && <div className="actions">{actions}</div>}
  </div>
}
