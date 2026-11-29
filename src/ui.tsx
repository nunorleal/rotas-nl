import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { Bike, CarFront, ChevronDown, Compass, BriefcaseBusiness, Footprints, MapPin, Flag, Palmtree, X, ImagePlus, Plus, MapPinned, Mountain } from 'lucide-react'
import { statuses, type Category, type CategoryIcon, type Status } from './model.ts'
import { readPhoto } from './transfer.ts'
import { version } from '../package.json'

export const categoryGlyphs = {
  bike: Bike, car: CarFront, palm: Palmtree, compass: Compass, briefcase: BriefcaseBusiness,
  cycle: Bike, foot: Footprints, pin: MapPin, flag: Flag,
}
export const categoryIconLabels: Record<CategoryIcon, string> = {
  bike: 'Mota', car: 'Carro', palm: 'Palmeira', compass: 'Bússola', briefcase: 'Mala',
  cycle: 'Bicicleta', foot: 'Pegadas', pin: 'Marcador', flag: 'Bandeira',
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
    <ChevronDown aria-hidden="true" size={13} />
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
