import { useCallback, useEffect, useRef, useState } from 'react'
import { api, local } from './api'
import type { CashSession, Config, Menu, Sale } from './types'
import { Banner, Button, Modal } from './ui'
import { discardOffline, offlineQueue, onQueueChange, syncOffline } from './offline'
import { itemTitle } from './report'
import { money, time } from './format'
import { APP_VERSION } from './version'
import OpenSession from './views/OpenSession'
import Sell from './views/Sell'
import SalesList from './views/SalesList'
import CloseSession from './views/CloseSession'
import Admin from './views/Admin'

type View = 'sell' | 'sales' | 'close' | 'admin'
const SESSION_KEY = 'pbp.sessionId'
// La caja principal es el navegador del mismo computador que corre el servidor.
const IS_MAIN = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)

export default function App() {
  const [menu, setMenu] = useState<Menu | null>(null)
  const [config, setConfig] = useState<Config>({ printerMode: 'none', defaultPaymentMethod: 'pos', paymentMethods: [] })
  const [session, setSession] = useState<CashSession | null>(null)
  const [view, setView] = useState<View>('sell')
  const [online, setOnline] = useState(true)
  const [bootError, setBootError] = useState('')
  const [notice, setNotice] = useState('')
  const [queue, setQueue] = useState<Sale[]>(offlineQueue)
  const [inboxCount, setInboxCount] = useState(0)
  const [panel, setPanel] = useState<'queue' | 'inbox' | null>(null)
  const menuVersion = useRef('')
  const eventStarted = useRef('')
  const current = useRef<{ session: CashSession | null; view: View }>({ session: null, view: 'sell' })
  current.current = { session, view }

  const reloadMenu = useCallback(async () => {
    const [m, c] = await Promise.all([api.menu(), api.config()])
    menuVersion.current = m.updatedAt || ''
    setMenu(m)
    setConfig(c)
  }, [])

  const boot = useCallback(async () => {
    try {
      await reloadMenu()
      const sessions = await api.sessions()
      const id = local.get<string>(SESSION_KEY)
      setSession(sessions.find((s) => s.id === id && !s.closedAt) || null)
      setBootError('')
    } catch (e) {
      setBootError((e as Error).message)
    }
  }, [reloadMenu])

  useEffect(() => {
    boot()
  }, [boot])

  // Reintenta solo si no pudo cargar al inicio.
  useEffect(() => {
    if (!bootError) return
    const t = setInterval(boot, 3000)
    return () => clearInterval(t)
  }, [bootError, boot])

  useEffect(() => onQueueChange(() => setQueue(offlineQueue())), [])

  // Ping al servidor: indicador de conexión + recarga del menú si cambió.
  useEffect(() => {
    const tick = async () => {
      try {
        const { session: s, view: v } = current.current
        const h = await api.health(s?.id)
        setOnline(true)
        // El servidor se actualizó: recargar para usar la misma versión (el carrito y la venta pendiente quedan guardados).
        if (h.version && h.version !== APP_VERSION) {
          let already = false
          try {
            already = sessionStorage.getItem('pbp.reloadedFor') === h.version
            sessionStorage.setItem('pbp.reloadedFor', h.version)
          } catch {}
          if (!already) return location.reload()
          setNotice(`Esta pantalla es v${APP_VERSION} y el servidor v${h.version}. Recarga la página (o borra el caché del navegador).`)
        }
        if (offlineQueue().length) syncOffline()
        setInboxCount(h.offlinePending || 0)
        if (h.config) setConfig((c) => (JSON.stringify(c) === JSON.stringify(h.config) ? c : h.config!))
        // Cerrada desde Admin en otro equipo (si está en "Cerrar caja", esa pantalla muestra el resultado).
        if (s && h.sessionClosed && v !== 'close') {
          local.set(SESSION_KEY, null)
          setSession(null)
          setView('sell')
          setNotice(`${s.cashRegister} fue cerrada desde Admin. Abre una caja nueva para seguir vendiendo.`)
        }
        // Si el admin reinició las ventas, las cajas abiertas dejan de existir: volver a abrir caja.
        if (eventStarted.current && h.eventStartedAt !== eventStarted.current) boot()
        else if (menuVersion.current && h.menuVersion !== menuVersion.current) reloadMenu().catch(() => {})
        eventStarted.current = h.eventStartedAt
      } catch {
        setOnline(false)
      }
    }
    tick()
    const t = setInterval(tick, 5000)
    return () => clearInterval(t)
  }, [reloadMenu, boot])

  const startSession = (s: CashSession) => {
    setNotice('')
    local.set(SESSION_KEY, s.id)
    setSession(s)
    setView('sell')
  }

  const endSession = () => {
    local.set(SESSION_KEY, null)
    setSession(null)
    setView('sell')
  }

  if (!menu) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="text-5xl">🍔</div>
        <h1 className="text-2xl font-bold">POS Buddy Pocket</h1>
        {bootError ? (
          <>
            <p className="max-w-sm text-red-700">{bootError}</p>
            <p className="max-w-sm text-sm text-gray-500">Revisa que este equipo esté conectado al WiFi del food truck y que el servidor esté encendido en el computador. Reintentando…</p>
            <Button onClick={boot}>Reintentar ahora</Button>
          </>
        ) : (
          <p className="text-gray-500">Cargando…</p>
        )}
      </div>
    )
  }

  const tabs: { id: View; label: string }[] = session
    ? [
        { id: 'sell', label: 'Vender' },
        { id: 'sales', label: 'Ventas' },
        { id: 'close', label: 'Caja' },
        { id: 'admin', label: 'Admin' },
      ]
    : []

  const tabButtons = (cls: string) =>
    tabs.map((t) => (
      <button
        key={t.id}
        onClick={() => setView(t.id)}
        className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold ${cls} ${view === t.id ? 'bg-white text-gray-900' : 'text-gray-300 hover:bg-gray-800'}`}
      >
        {t.label}
      </button>
    ))

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 bg-gray-900 text-white">
        <div className="flex items-center gap-3 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold leading-tight sm:text-base">🍔 {menu.eventName}</div>
            <div className="truncate text-xs text-gray-400">
              {session ? `${session.cashRegister} · ${session.cashier}` : 'POS Buddy Pocket'} · v{APP_VERSION}
            </div>
          </div>
          <nav className="hidden gap-1 sm:flex">{tabButtons('')}</nav>
          {queue.length > 0 && (
            <button onClick={() => setPanel('queue')} className="shrink-0 rounded-full bg-amber-400 px-2 py-1 text-xs font-bold text-gray-900">
              📤 {queue.length} sin subir
            </button>
          )}
          {IS_MAIN && inboxCount > 0 && (
            <button onClick={() => setPanel('inbox')} className="shrink-0 animate-pulse rounded-full bg-amber-400 px-2 py-1 text-xs font-bold text-gray-900">
              📥 {inboxCount} sin conexión
            </button>
          )}
          <FullscreenButton />
          <div className={`flex shrink-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs font-semibold ${online ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500 text-white'}`} title="Conexión con el servidor">
            <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'animate-pulse bg-white'}`} />
            {online ? 'Conectado' : 'SIN CONEXIÓN'}
          </div>
        </div>
        {tabs.length > 0 && <nav className="flex gap-1 px-2 pb-2 sm:hidden">{tabButtons('flex-1 px-1')}</nav>}
      </header>

      {!online && <div className="bg-red-600 px-3 py-1.5 text-center text-sm font-semibold text-white">Sin conexión con el servidor — revisa el WiFi. Puedes seguir vendiendo: las ventas quedan en este equipo y se suben solas al volver.</div>}

      {notice && (
        <div className="flex items-center gap-3 bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900">
          <span className="flex-1">{notice}</span>
          <button onClick={() => setNotice('')} className="rounded px-2 text-lg leading-none" aria-label="Cerrar aviso">
            ×
          </button>
        </div>
      )}

      {panel === 'queue' && <QueuePanel queue={queue} online={online} onClose={() => setPanel(null)} />}
      {panel === 'inbox' && <InboxPanel onClose={() => setPanel(null)} onChanged={setInboxCount} />}

      <main className="min-h-0 flex-1">
        {!session ? (
          view === 'admin' ? (
            <Admin menu={menu} config={config} onMenuSaved={reloadMenu} onBack={() => setView('sell')} />
          ) : (
            <OpenSession onOpened={startSession} onAdmin={() => setView('admin')} />
          )
        ) : view === 'sell' ? (
          <Sell menu={menu} config={config} session={session} online={online} onMenuChanged={reloadMenu} />
        ) : view === 'sales' ? (
          <SalesList session={session} />
        ) : view === 'close' ? (
          <CloseSession session={session} methods={config.paymentMethods} onClosed={endSession} />
        ) : (
          <Admin menu={menu} config={config} onMenuSaved={reloadMenu} />
        )}
      </main>
    </div>
  )
}

function FullscreenButton() {
  const [full, setFull] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  if (!document.fullscreenEnabled) return null // iPhone: usar "Agregar a pantalla de inicio"
  return (
    <button
      onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}
      className="shrink-0 rounded-lg px-2 py-1 text-lg leading-none text-gray-300 hover:bg-gray-800"
      title={full ? 'Salir de pantalla completa' : 'Pantalla completa'}
      aria-label={full ? 'Salir de pantalla completa' : 'Pantalla completa'}
    >
      {full ? '🗗' : '⛶'}
    </button>
  )
}

function SaleLines({ sale }: { sale: Sale }) {
  return (
    <div className="text-sm">
      {sale.items.map((it, i) => (
        <div key={i}>
          <b>
            {it.qty} x {itemTitle(it)}
          </b>
          {it.modifiers
            .filter((m) => m.type !== 'variante')
            .map((m) => (
              <span key={m.name} className="text-gray-600">
                {' '}
                · {m.type === 'quitar' ? 'sin' : '+'} {m.name}
              </span>
            ))}
          {it.note && <span className="italic text-gray-500"> “{it.note}”</span>}
        </div>
      ))}
    </div>
  )
}

// En este equipo: ventas hechas sin conexión que todavía no se suben al servidor.
function QueuePanel({ queue, online, onClose }: { queue: Sale[]; online: boolean; onClose: () => void }) {
  return (
    <Modal title="Ventas sin subir" onClose={onClose}>
      <div className="space-y-3">
        <Banner kind="info">{online ? 'Hay conexión: se están subiendo solas.' : 'Se subirán solas cuando vuelva la conexión. No borres los datos del navegador.'}</Banner>
        {queue.map((s) => (
          <div key={s.id} className="space-y-2 rounded-xl border border-gray-200 p-3">
            <div className="flex justify-between font-bold">
              <span>
                {s.localCode} {s.customerName && `· ${s.customerName}`}
              </span>
              <span className="tabular-nums">{money(s.total)}</span>
            </div>
            <div className="text-xs text-gray-500">{time(s.createdAt)}</div>
            <SaleLines sale={s} />
            {s.syncError && (
              <>
                <Banner kind="error">El servidor no la aceptó: {s.syncError}</Banner>
                <button
                  className="text-sm font-semibold text-red-600"
                  onClick={() => confirm(`¿Descartar ${s.localCode}? Ya fue cobrada: anótala a mano para el cuadre.`) && discardOffline(s.id)}
                >
                  Descartar
                </button>
              </>
            )}
          </div>
        ))}
        {!queue.length && <p className="text-center text-gray-400">Todo subido ✅</p>}
      </div>
    </Modal>
  )
}

// Caja principal: pedidos que llegaron de cajas que estuvieron sin conexión. Se imprimen uno a uno (o se dan por entregados).
function InboxPanel({ onClose, onChanged }: { onClose: () => void; onChanged: (n: number) => void }) {
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      const list = await api.offlinePending()
      setSales(list)
      onChanged(list.length)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [onChanged])
  useEffect(() => {
    load()
  }, [load])

  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id)
    setError('')
    try {
      const r = (await fn()) as { print?: { ok: boolean; error?: string } }
      if (r?.print && !r.print.ok) setError(r.print.error || 'No se pudo imprimir')
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  return (
    <Modal title="Pedidos hechos sin conexión" onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm text-gray-600">Estas ventas se hicieron mientras una caja estaba sin conexión. Imprime la comanda solo si cocina todavía no tiene el pedido.</p>
        {error && <Banner kind="error">{error}</Banner>}
        {sales?.map((s) => (
          <div key={s.id} className="space-y-2 rounded-xl border border-gray-200 p-3">
            <div className="flex justify-between gap-2 font-bold">
              <span>
                #{s.number} {s.customerName && `· ${s.customerName}`}
              </span>
              <span className="tabular-nums">{money(s.total)}</span>
            </div>
            <div className="text-xs text-gray-500">
              {s.cashRegister} · vendido a las {time(s.createdAt)}
            </div>
            <SaleLines sale={s} />
            <div className="grid grid-cols-2 gap-2">
              <Button variant="primary" disabled={!!busy} onClick={() => act(s.id, () => api.reprint(s.id))}>
                🖨 Imprimir comanda
              </Button>
              <Button variant="secondary" disabled={!!busy} onClick={() => act(s.id, () => api.markHandled(s.id))}>
                Ya se entregó
              </Button>
            </div>
          </div>
        ))}
        {sales && !sales.length && <p className="text-center text-gray-400">No hay pedidos pendientes ✅</p>}
      </div>
    </Modal>
  )
}
