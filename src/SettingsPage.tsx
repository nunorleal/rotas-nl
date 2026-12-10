import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { isAuthApiError, type Session } from '@supabase/supabase-js'
import { Cloud, CloudOff, Download, FileDown, FileUp, KeyRound, Mail, Monitor, Moon, Pencil, Plus, RefreshCcw, Smartphone, Sun, Tags, Trash2, Undo2 } from 'lucide-react'
import { browserKey, canResolveShortLinks, hasServerFunctions } from './google.ts'
import { emailAccessCredentials } from './links.ts'
import { formatDate, type Category, type SavedPoint, type Settings } from './model.ts'
import { savedPointName } from './SavedPoints.tsx'
import type { RecoverableKind } from './storage.ts'
import { heiGitAccount, openRouteKey, saveOpenRouteKey } from './openrouteservice.ts'
import { cloud, useLibrary } from './useLibrary.ts'
import { categoryGlyphs, Field, PageTitle } from './ui.tsx'

type InstallPrompt = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
let installEvent: InstallPrompt | undefined
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  installEvent = event as InstallPrompt
  window.dispatchEvent(new Event('rotas-install-ready'))
})

function SettingsSection({ title, icon, text, children }: { title: string; icon: ReactNode; text?: string; children: ReactNode }) {
  return <section className="panel settings-section">
    <header><span className="stat-icon tone-teal">{icon}</span><div><h2>{title}</h2>{text && <p>{text}</p>}</div></header>
    {children}
  </section>
}
const deletedTypes: { kind: RecoverableKind; label: string }[] = [
  { kind: 'routes', label: 'Trajeto' }, { kind: 'trips', label: 'Viagem' }, { kind: 'categories', label: 'Categoria' },
  { kind: 'saved_points', label: 'Ponto' }, { kind: 'point_folders', label: 'Pasta de pontos' },
]

function RecentlyDeleted({ library, notify }: {
  library: ReturnType<typeof useLibrary>; notify: (message: string, error?: boolean) => void
}) {
  const [restoring, setRestoring] = useState(false)
  const items = deletedTypes.flatMap(({ kind, label }) => library.library[kind].filter(item => item.deleted)
    .map(item => ({ kind, label, item }))).sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt))
  return <SettingsSection title="Itens eliminados" icon={<Trash2 size={19} />}>
    {items.length ? <ul className="deleted-items">{items.map(({ kind, label, item }) =>
      <li key={kind + '/' + item.id}>
        <div><strong>{kind === 'saved_points' ? savedPointName(item as SavedPoint) : item.name}</strong>
          <small>{label} · {formatDate(item.updatedAt)}</small></div>
        <button type="button" className="button secondary small" aria-label={`Restaurar ${item.name}`} disabled={restoring} onClick={async () => {
          setRestoring(true)
          try { await library.restoreItem(kind, item.id); notify('Eliminação desfeita.') }
          catch (error) { notify(error instanceof Error ? error.message : 'Não foi possível restaurar o registo.', true) }
          finally { setRestoring(false) }
        }}><Undo2 size={16} /> Restaurar</button>
      </li>)}</ul> : <p className="form-hint">Ainda não há itens eliminados.</p>}
  </SettingsSection>
}

export function SettingsPage({ settings, onSettings, session, library, categories, addCategory, editCategory, removeCategory,
  exportBackup, restoreBackup, importFile, notify, cachedAccount, closeCachedLibrary, accessLinkError }: {
  settings: Settings; onSettings: (patch: Partial<Settings>) => void; session: Session | null
  cachedAccount: boolean; closeCachedLibrary: () => void; accessLinkError?: string
  library: ReturnType<typeof useLibrary>; categories: Category[]; addCategory: () => void
  editCategory: (category: Category) => void; removeCategory: (category: Category) => void
  exportBackup: (includeKey: boolean) => void; restoreBackup: (file: File) => Promise<void>; importFile: (file: File) => Promise<void>
  notify: (message: string, error?: boolean) => void
}) {
  const [email, setEmail] = useState('')
  const [emailSentTo, setEmailSentTo] = useState('')
  const [code, setCode] = useState('')
  const [magicBusy, setMagicBusy] = useState(false)
  const [accessError, setAccessError] = useState('')
  const [pasteError, setPasteError] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [install, setInstall] = useState(installEvent)
  const [fileBusy, setFileBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [integration, setIntegration] = useState('')
  const [routingKey, setRoutingKey] = useState('')
  const [routingConfigured, setRoutingConfigured] = useState(() => !!openRouteKey())
  const [includeRoutingKey, setIncludeRoutingKey] = useState(false)
  const [standalone, setStandalone] = useState(window.matchMedia('(display-mode: standalone)').matches ||
    !!(navigator as Navigator & { standalone?: boolean }).standalone)
  useEffect(() => {
    const ready = () => setInstall(installEvent)
    const installed = () => { installEvent = undefined; setInstall(undefined); setStandalone(true) }
    window.addEventListener('rotas-install-ready', ready)
    window.addEventListener('appinstalled', installed)
    return () => {
      window.removeEventListener('rotas-install-ready', ready)
      window.removeEventListener('appinstalled', installed)
    }
  }, [])
  async function login() {
    if (!cloud || magicBusy || passwordBusy) return
    setAccessError('')
    setMagicBusy(true)
    try {
      const { error } = await cloud.auth.signInWithOtp({ email: email.trim(),
        options: { emailRedirectTo: new URL(import.meta.env.BASE_URL, location.origin).href } })
      if (error) throw error
      setEmailSentTo(email.trim())
      notify(standalone ? 'Copia o link do email e cola-o aqui para entrar na app.' :
        'Abre o link de acesso ou cola-o aqui para entrar.')
    } catch (error) {
      if (isAuthApiError(error) && error.code === 'email_address_not_authorized') {
        setAccessError('O serviço de email do Supabase aceita endereços da equipa do projeto. Confirma o email que usaste no computador.')
      } else if (isAuthApiError(error) && error.status === 429) {
        setAccessError(/email rate limit exceeded/i.test(error.message)
          ? 'O Supabase atingiu o limite de envio de emails. Verifica se já tens um link recente na caixa de entrada ou tenta mais tarde.'
          : 'Foram feitos demasiados pedidos seguidos. Verifica se já recebeste um link e aguarda antes de voltar a pedir.')
      } else {
        setAccessError('Não foi possível enviar o email de acesso. Confirma o endereço e tenta novamente.')
      }
    }
    finally { setMagicBusy(false) }
  }
  async function verifyCode(event: FormEvent) {
    event.preventDefault()
    if (!cloud || !emailSentTo || magicBusy || passwordBusy) return
    setMagicBusy(true)
    try {
      const { error } = await cloud.auth.verifyOtp({ email: emailSentTo, token: code.trim(), type: 'email' })
      if (error) throw error
    } catch { notify('O código é inválido ou expirou. Confirma o email ou pede um novo código.', true) }
    finally { setMagicBusy(false) }
  }
  async function verifyLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!cloud || magicBusy || passwordBusy) return
    const form = event.currentTarget
    const input = String(new FormData(form).get('accessLink') ?? '')
    const credentials = emailAccessCredentials(input, import.meta.env.VITE_SUPABASE_URL)
    if (!credentials) {
      setPasteError('Copia a ligação original do botão no email de acesso e cola-a aqui.')
      return
    }
    setPasteError('')
    setAccessError('')
    setMagicBusy(true)
    try {
      const { data, error } = await cloud.auth.verifyOtp(credentials)
      if (error) throw error
      if (!data.session) throw new Error('Missing session')
    } catch (error) {
      if (isAuthApiError(error) && error.status === 429) {
        setPasteError('Foram feitas demasiadas tentativas. Aguarda um pouco antes de voltar a confirmar o link.')
      } else if (isAuthApiError(error) && (error.code === 'otp_expired' || error.status === 403)) {
        form.reset()
        setPasteError('O link expirou ou já foi usado. Pede um novo e copia-o antes de abrir.')
      } else {
        setPasteError('Não foi possível iniciar sessão. Verifica a ligação à Internet e tenta novamente.')
      }
    } finally { setMagicBusy(false) }
  }
  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!cloud || passwordBusy || magicBusy) return
    const form = event.currentTarget
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    if (!session && submitter?.getAttribute('value') === 'email-link') {
      if (form.querySelector<HTMLInputElement>('input[type="email"]')?.reportValidity()) {
        setPasswordError('')
        await login()
      }
      return
    }
    const password = String(new FormData(form).get('password') ?? '')
    setPasswordBusy(true)
    setPasswordError('')
    try {
      if (session) {
        const { error } = await cloud.auth.updateUser({ password })
        if (error) throw error
        form.reset()
        notify('Palavra-passe guardada. Já podes entrar com o teu email e esta palavra-passe noutro dispositivo.')
      } else {
        const { error } = await cloud.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      }
    } catch (error) {
      if (isAuthApiError(error) && error.code === 'invalid_credentials') {
        setPasswordError('O email ou a palavra-passe não está correto. Se ainda não tens palavra-passe, cria uma no dispositivo onde já tens sessão.')
      } else if (isAuthApiError(error) && error.code === 'weak_password') {
        setPasswordError('Escolhe uma palavra-passe mais forte, com letras, números e símbolos.')
      } else if (isAuthApiError(error) && error.code === 'reauthentication_needed') {
        setPasswordError('O Supabase pede uma sessão recente para definir a palavra-passe. Volta a iniciar sessão com um link de acesso.')
      } else if (isAuthApiError(error) && error.status === 429) {
        setPasswordError('Foram feitas demasiadas tentativas. Aguarda um pouco antes de voltar a tentar.')
      } else {
        setPasswordError(session ? 'Não foi possível guardar a palavra-passe.' : 'Não foi possível iniciar sessão com a palavra-passe.')
      }
    } finally { setPasswordBusy(false) }
  }
  async function useFile(file: File | undefined, handler: (file: File) => Promise<void>) {
    if (!file) return
    setFileBusy(true)
    try { await handler(file) }
    catch (error) { notify(error instanceof Error ? error.message : 'Não foi possível abrir o ficheiro.', true) }
    finally { setFileBusy(false) }
  }
  return <>
    <PageTitle title="Definições" detail="Personaliza a aplicação e gere os teus dados." />
    <div className="settings-grid">
      <SettingsSection title="Aparência" icon={<Sun size={19} />} text="Escolhe o tema que preferes.">
        <div className="appearance-choices">
          {([
            ['system', 'Automático', Monitor], ['light', 'Claro', Sun], ['dark', 'Escuro', Moon],
          ] as const).map(([theme, label, Icon]) => <button type="button" className="button secondary" aria-pressed={settings.theme === theme}
            key={theme} onClick={() => onSettings({ theme })}><Icon size={18} />{label}</button>)}
        </div>
      </SettingsSection>

      <SettingsSection title="Conta e sincronização" icon={session ? <Cloud size={19} /> : <CloudOff size={19} />}
        text={session ? session.user.email : cachedAccount ? 'A biblioteca da conta está guardada neste dispositivo. Inicia sessão para sincronizar.' :
          cloud ? 'Inicia sessão para sincronizar os dados entre dispositivos.' : 'Estás a usar a biblioteca neste dispositivo.'}>
        {session ? <>
          <p className="notice" role="status">{library.status}{library.pending ? ` · ${library.pending} por enviar` : ''}</p>
          <div className="actions">
            <button className="button secondary" onClick={() => void library.sync()}><RefreshCcw size={17} /> Sincronizar</button>
            <button className="button secondary" onClick={async () => {
              if (!window.confirm('Juntar os dados guardados sem conta neste dispositivo?')) return
              try {
                const count = await library.importDevice()
                notify(count ? `Registos adicionados à conta: ${count}.` : 'Não há novos dados locais para juntar.')
              } catch { notify('Não foi possível juntar os dados deste dispositivo.', true) }
            }}>Juntar dados locais</button>
            <button className="button ghost" onClick={async () => {
              const { error } = await cloud!.auth.signOut({ scope: 'local' })
              if (error) notify('Não foi possível terminar a sessão.', true)
            }}>Terminar sessão</button>
          </div>
          <details className="settings-access-link">
            <summary>Definir palavra-passe</summary>
            <form className="settings-login" onSubmit={submitPassword}>
              <Field label="Nova palavra-passe"><input name="password" type="password" autoComplete="new-password" minLength={8} required
                onChange={() => setPasswordError('')} /></Field>
              <button className="button secondary" disabled={passwordBusy}>Guardar palavra-passe</button>
            </form>
            {passwordError && <p className="error" role="alert">{passwordError}</p>}
          </details>
          {!!library.conflicts.length && <div className="conflicts">
            <h3>Alterações em conflito</h3>
            <p>O mesmo registo foi alterado em dois dispositivos. Escolhe a versão a guardar.</p>
            {library.conflicts.map(entry => <div key={entry.kind + entry.value.id} className="conflict">
              <strong>{String(entry.value.name ?? 'Preferências')}</strong>
              <p>Dispositivo · {entry.value.deleted ? 'Eliminação' : String(entry.value.name ?? 'Preferências')}<br />
                Conta · {entry.conflict?.payload.deleted ? 'Eliminação' : String(entry.conflict?.payload.name ?? 'Preferências')}</p>
              <div className="actions">
                <button className="button secondary" onClick={() => void library.resolve(entry.kind, entry.value.id, true).catch(() => notify('Não foi possível resolver o conflito.', true))}>Manter deste dispositivo</button>
                <button className="button secondary" onClick={() => void library.resolve(entry.kind, entry.value.id, false).catch(() => notify('Não foi possível resolver o conflito.', true))}>Usar versão da conta</button>
              </div>
            </div>)}
          </div>}
        </> : cloud ? <>
          <form className="settings-login" onSubmit={submitPassword}>
            <Field label="Email"><input type="email" name="email" autoComplete="username" value={email} required onChange={event => {
              setEmail(event.target.value); setEmailSentTo(''); setCode(''); setAccessError(''); setPasswordError('')
            }} /></Field>
            <Field label="Palavra-passe"><input name="password" type="password" autoComplete="current-password" required
              onChange={() => setPasswordError('')} /></Field>
            <button className="button primary" disabled={passwordBusy || magicBusy}>Entrar</button>
            <button type="submit" value="email-link" formNoValidate className="button secondary" disabled={passwordBusy || magicBusy}>
              <Mail size={17} />Enviar link de acesso
            </button>
          </form>
          {passwordError && <p className="error" role="alert">{passwordError}</p>}
          {(accessError || (!emailSentTo && accessLinkError)) &&
            <p className="error" role="alert">{accessError || accessLinkError}</p>}
          <details className="settings-access-link" open={standalone}>
            <summary>Colar link de acesso</summary>
            <p className="form-hint">No email, mantém o dedo sobre o link e escolhe «Copiar ligação». Cola-o aqui antes de o abrir.</p>
            <form className="settings-login" onSubmit={verifyLink}>
              <Field label="Link do email"><input type="password" name="accessLink" autoComplete="off" maxLength={4096}
                required onChange={() => setPasteError('')} /></Field>
              <button className="button secondary" disabled={magicBusy || passwordBusy}>Entrar com o link</button>
            </form>
            {pasteError && <p className="error" role="alert">{pasteError}</p>}
          </details>
          {emailSentTo && <form className="settings-login" onSubmit={verifyCode}>
            <Field label="Código do email"><input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" value={code}
              onChange={event => setCode(event.target.value)} required /></Field>
            <button className="button secondary" disabled={magicBusy || passwordBusy}>Confirmar código</button>
          </form>}
          {cachedAccount && <button className="button ghost" onClick={closeCachedLibrary}>Fechar a biblioteca da conta</button>}
        </> : <p className="form-hint">A sincronização fica disponível quando a instalação estiver ligada a um projeto Supabase.</p>}
      </SettingsSection>

      <SettingsSection title="Categorias" icon={<Tags size={19} />} text="Organiza os percursos por tipo ou finalidade.">
        <ul className="category-list">{categories.map(category => {
          const Icon = categoryGlyphs[category.icon]
          return <li key={category.id}>
            <span className="category-dot" style={{ color: category.color }}><Icon size={18} /></span><strong>{category.name}</strong>
            <button className="icon-button" aria-label={`Editar ${category.name}`} onClick={() => editCategory(category)}><Pencil size={16} /></button>
            <button className="icon-button danger-text" aria-label={`Eliminar ${category.name}`} onClick={() => removeCategory(category)}><Trash2 size={16} /></button>
          </li>
        })}</ul>
        <button className="button secondary" onClick={addCategory}><Plus size={17} /> Nova categoria</button>
      </SettingsSection>

      <SettingsSection title="Mapas online" icon={<KeyRound size={19} />} text="Os percursos aparecem sobre o OpenStreetMap. Nos mapas interativos, a app usa Google Maps quando está configurado.">
        <label className="setting-check"><input type="checkbox" checked={settings.mapsEnabled} onChange={event => onSettings({ mapsEnabled: event.target.checked })} /> Ativar mapas online</label>
        <p className="form-hint">Chave do mapa · {browserKey ? 'configurada nesta instalação' : 'por configurar'}.</p>
        <p className="form-hint">{hasServerFunctions
          ? 'O cálculo e a localização de endereços usam funções de servidor. Os pedidos são iniciados por ti.'
          : canResolveShortLinks
            ? 'A interpretação automática de links encurtados está ativa. O cálculo e a geocodificação requerem a integração Google.'
            : 'O cálculo, a geocodificação e a interpretação automática de links encurtados requerem uma função de servidor.'}</p>
        {hasServerFunctions && <button className="button secondary" disabled={checking} onClick={async () => {
          setIntegration(''); setChecking(true)
          try {
            const response = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(7000) })
            if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error()
            const data = await response.json()
            setIntegration(`Cálculo · ${data.routes ? 'configurado' : 'por configurar'}. Geocodificação · ${data.geocoding ? 'configurada' : 'por configurar'}.`)
          } catch { setIntegration('As funções de servidor estão indisponíveis nesta ligação.') }
          finally { setChecking(false) }
        }}><RefreshCcw size={17} />{checking ? 'A verificar…' : 'Verificar integração'}</button>}
        {integration && <p role="status" className="notice">{integration}</p>}
      </SettingsSection>

      <SettingsSection title="openrouteservice" icon={<KeyRound size={19} />} text="Calcula quilómetros, duração e traçado com dados do OpenStreetMap.">
        <form className="settings-login" onSubmit={event => {
          event.preventDefault()
          try {
            saveOpenRouteKey(routingKey)
            setRoutingConfigured(true)
            setRoutingKey('')
            notify('Chave do openrouteservice guardada neste navegador.')
          } catch (error) { notify((error as Error).message, true) }
        }}>
          <Field label="Chave do openrouteservice">
            <input type="password" autoComplete="off" spellCheck={false} maxLength={512} value={routingKey}
              placeholder={routingConfigured ? 'Chave configurada' : 'Cola a chave Standard da HeiGIT'}
              onChange={event => setRoutingKey(event.target.value)} required />
          </Field>
          <button className="button secondary" disabled={!routingKey.trim()}>Guardar chave</button>
        </form>
        <p className="form-hint">A chave fica neste navegador. Ao calcular, a app envia as coordenadas à HeiGIT.</p>
        <div className="actions">
          <a className="button secondary" href={heiGitAccount} target="_blank" rel="noopener noreferrer">Obter chave gratuita</a>
          {routingConfigured && <button type="button" className="button ghost" onClick={() => {
            try { saveOpenRouteKey(''); setRoutingConfigured(false); setIncludeRoutingKey(false); notify('Chave removida.') }
            catch { notify('Não foi possível remover a chave.', true) }
          }}>Remover chave</button>}
        </div>
      </SettingsSection>

      <RecentlyDeleted library={library} notify={notify} />

      <SettingsSection title="Importação e cópias de segurança" icon={<Download size={19} />} text="Importa ficheiros de navegação ou guarda uma cópia da biblioteca.">
        <div className="actions">
          <label className="button secondary upload"><FileUp size={17} />{fileBusy ? 'A ler ficheiro…' : 'Importar GPX, KML ou KMZ'}
            <input type="file" accept=".gpx,.kml,.kmz" disabled={fileBusy} onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              void useFile(file, importFile)
            }} />
          </label>
          <button className="button secondary" onClick={() => {
            exportBackup(includeRoutingKey)
            setIncludeRoutingKey(false)
          }}><FileDown size={17} /> Exportar JSON</button>
          <label className="button secondary upload"><FileUp size={17} /> Restaurar JSON
            <input type="file" accept=".json,application/json" disabled={fileBusy} onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              void useFile(file, async selected => {
                await restoreBackup(selected)
                setRoutingConfigured(!!openRouteKey())
              })
            }} />
          </label>
        </div>
        {routingConfigured && <>
          <label className="setting-check"><input type="checkbox" checked={includeRoutingKey}
            onChange={event => setIncludeRoutingKey(event.target.checked)} /> Incluir a chave do openrouteservice no JSON</label>
          {includeRoutingKey && <p className="form-hint">A chave ficará legível no ficheiro. Guarda-o num local privado.</p>}
        </>}
        <p className="form-hint">Para o Google My Maps, importa o KML ou KMZ exportado a partir do teu mapa.</p>
      </SettingsSection>

      <SettingsSection title="Instalar Rotas NL" icon={<Smartphone size={19} />} text="Abre a biblioteca a partir do ecrã principal.">
        {standalone ? <p className="notice">A aplicação está em modo independente.</p> : install ? <button className="button primary"
          onClick={async () => {
            try {
              await install.prompt()
              const answer = await install.userChoice
              if (answer.outcome === 'accepted') setStandalone(true)
            } catch { notify('Usa a opção de instalação no menu do navegador.', true) }
            finally { installEvent = undefined; setInstall(undefined) }
          }}><Download size={17} /> Instalar aplicação</button> : <ul className="install-help">
          <li><strong>iPhone ou iPad</strong> · No Safari, partilha a página e escolhe «Adicionar ao ecrã principal».</li>
          <li><strong>Mac</strong> · No Safari, usa «Adicionar à Dock» no menu Ficheiro.</li>
          <li><strong>Android</strong> · No Chrome, usa «Instalar aplicação» no menu.</li>
        </ul>}
      </SettingsSection>
    </div>
  </>
}
