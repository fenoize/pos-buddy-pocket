import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { dateTime, money, time } from '../format'
import { byHour, byProduct, bySession, cashFlow, exportExcel, methodRows, summarize } from '../report'
import { uuid } from '../api'
import type { BackupStatus, CashMove, CashSession, Config, Info, Menu, PaymentDetail, PaymentMethodConfig, Sale, Settings } from '../types'
import { Banner, Button, Field, inputClass, Modal, PinPrompt, Stat } from '../ui'
import CloseSession from './CloseSession'
import MenuEditor from './MenuEditor'
import { SaleDetail } from './SalesList'
import SalesBrowser from './SalesBrowser'

type Tab = 'report' | 'menu' | 'connect' | 'settings' | 'data'
let unlocked = false

export default function Admin({ menu, config, onMenuSaved, onBack }: { menu: Menu; config: Config; onMenuSaved: () => Promise<void>; onBack?: () => void }) {
  const [authed, setAuthed] = useState(unlocked)
  const [tab, setTab] = useState<Tab>('report')

  if (!authed)
    return (
      <PinPrompt
        onOk={() => {
          unlocked = true
          setAuthed(true)
        }}
        onCancel={() => onBack?.()}
      />
    )

  const tabs: [Tab, string][] = [
    ['report', 'Reporte'],
    ['menu', 'Menú'],
    ['connect', 'Cajas'],
    ['settings', 'Impresora y ajustes'],
    ['data', 'Respaldo'],
  ]

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-gray-200 bg-white px-2 py-2">
        {onBack && (
          <button onClick={onBack} className="whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold text-gray-600 hover:bg-gray-100">
            ← Volver
          </button>
        )}
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold ${tab === id ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-100'}`}>
            {label}
          </button>
        ))}
        <button
          onClick={() => {
            unlocked = false
            setAuthed(false)
          }}
          className="ml-auto whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold text-gray-500 hover:bg-gray-100"
        >
          🔒 Bloquear
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'report' && <Report eventName={menu.eventName} methods={config.paymentMethods} />}
        {tab === 'menu' && <MenuEditor menu={menu} onSaved={onMenuSaved} />}
        {tab === 'connect' && <Connect methods={config.paymentMethods} />}
        {tab === 'settings' && <SettingsTab />}
        {tab === 'data' && <DataTab eventName={menu.eventName} />}
      </div>
    </div>
  )
}

function useEventData() {
  const [data, setData] = useState<{ sales: Sale[]; sessions: CashSession[]; moves: CashMove[] } | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      const [sales, sessions, moves] = await Promise.all([api.sales(), api.sessions(), api.cashMoves()])
      setData({ sales, sessions, moves })
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])
  return { data, error, load }
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-left text-gray-500">
            {head.map((h, i) => (
              <th key={h} className={`px-4 py-2 font-semibold ${i ? 'text-right' : ''}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-gray-100 last:border-0">
              {r.map((c, j) => (
                <td key={j} className={`px-4 py-2 ${j ? 'text-right tabular-nums' : 'font-medium'}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={head.length} className="px-4 py-6 text-center text-gray-400">
                Sin datos
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

function Report({ eventName, methods }: { eventName: string; methods: PaymentMethodConfig[] }) {
  const { data, error, load } = useEventData()
  const [open, setOpen] = useState<Sale | null>(null)
  const [exporting, setExporting] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [printMsg, setPrintMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [preview, setPreview] = useState('')
  if (!data) return <div className="p-8 text-center text-gray-500">{error || 'Cargando…'}</div>

  const sum = summarize(data.sales)

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-3 sm:p-6">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="success"
          disabled={exporting}
          onClick={async () => {
            setExporting(true)
            try {
              await exportExcel(eventName, data.sessions, data.sales, data.moves, methods)
            } finally {
              setExporting(false)
            }
          }}
        >
          ⬇ Exportar Excel
        </Button>
        <Button
          variant="secondary"
          disabled={printing}
          onClick={async () => {
            setPrinting(true)
            setPrintMsg(null)
            try {
              const r = await api.printSummary()
              setPreview(r.print.skipped ? r.text : '')
              setPrintMsg(r.print.ok ? { kind: 'ok', text: r.print.skipped ? 'Sin impresora configurada: abajo ves cómo saldría.' : 'Resumen enviado a la impresora.' } : { kind: 'error', text: r.print.error || 'Error al imprimir' })
            } catch (e) {
              setPrintMsg({ kind: 'error', text: (e as Error).message })
            } finally {
              setPrinting(false)
            }
          }}
        >
          🖨 Imprimir resumen
        </Button>
        <Button variant="secondary" onClick={load}>
          Actualizar
        </Button>
      </div>
      {error && <Banner kind="error">{error}</Banner>}
      {printMsg && <Banner kind={printMsg.kind}>{printMsg.text}</Banner>}
      {preview && <pre className="overflow-x-auto rounded-xl bg-white p-3 font-mono text-[11px] leading-tight shadow-sm">{preview}</pre>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label="Total vendido" value={money(sum.income)} sub="Sin canjes ni anuladas" />
        <Stat label="N° de ventas" value={String(sum.count)} />
        <Stat label="Ticket promedio" value={money(sum.count ? sum.income / sum.count : 0)} />
        <Stat label="Canjes / anuladas" value={`${money(sum.canje)} / ${money(sum.voided)}`} sub={`${sum.canjeCount} canjes · ${sum.voidCount} anuladas`} />
      </div>

      <section className="space-y-2">
        <h2 className="font-bold">Por medio de pago</h2>
        <Table head={['Medio', 'Monto', '%']} rows={methodRows(sum, methods).map(([label, amount]) => [label, money(amount), sum.income ? `${Math.round((amount / sum.income) * 100)}%` : '0%'])} />
      </section>

      <section className="space-y-2">
        <h2 className="font-bold">Por caja</h2>
        <Table
          head={['Caja', 'Estado', 'Ventas', 'Total', 'Efectivo', 'Diferencia']}
          rows={bySession(data.sessions, data.sales).map(({ session: s, summary: x }) => [
            `${s.cashRegister} (${s.cashier})`,
            s.closedAt ? 'Cerrada' : 'Abierta',
            x.count,
            money(x.income),
            money(x.cash),
            s.difference === undefined ? '—' : money(s.difference),
          ])}
        />
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="space-y-2">
          <h2 className="font-bold">Por producto</h2>
          <Table head={['Producto', 'Cant.', 'Monto', 'Canjes']} rows={byProduct(data.sales).map((p) => [p.name, p.qty, money(p.amount), p.canjeQty])} />
        </section>
        <section className="space-y-2">
          <h2 className="font-bold">Por hora</h2>
          <Table head={['Hora', 'Ventas', 'Monto']} rows={byHour(data.sales).map((h) => [h.hour, h.count, money(h.amount)])} />
        </section>
      </div>

      <section className="space-y-2">
        <h2 className="font-bold">Todas las ventas</h2>
        <SalesBrowser sales={data.sales} onOpen={setOpen} showCaja />
      </section>
      {open && (
        <SaleDetail
          sale={open}
          onClose={() => setOpen(null)}
          onChanged={() => {
            setOpen(null)
            load()
          }}
        />
      )}
    </div>
  )
}

function Connect({ methods }: { methods: PaymentMethodConfig[] }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [qrs, setQrs] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  useEffect(() => {
    api
      .info()
      .then(async (i) => {
        setInfo(i)
        const QR = await import('qrcode')
        const entries = await Promise.all(i.urls.map(async (u) => [u, await QR.toDataURL(u, { width: 320, margin: 1 })] as const))
        setQrs(Object.fromEntries(entries))
      })
      .catch((e) => setError(e.message))
  }, [])

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-3 sm:p-6">
      <ActiveSessions methods={methods} />
      <h2 className="pt-2 text-lg font-bold">Conectar un celular</h2>
      {error && <Banner kind="error">{error}</Banner>}
      <Banner kind="info">
        <b>Para sumar un celular como caja:</b> conéctalo al WiFi del food truck, <b>apaga sus datos móviles</b> (si no, el teléfono puede ignorar el WiFi sin Internet) y escanea el código o escribe la dirección en el navegador.
      </Banner>
      {info && !info.urls.length && <Banner kind="warn">Este computador no está conectado a ninguna red. Conéctalo al router.</Banner>}
      <div className="grid gap-4 sm:grid-cols-2">
        {info?.urls.map((u) => (
          <div key={u} className="flex flex-col items-center gap-3 rounded-2xl bg-white p-5 shadow-sm">
            {qrs[u] && <img src={qrs[u]} alt={u} className="h-56 w-56" />}
            <div className="select-all font-mono text-lg font-bold">{u}</div>
          </div>
        ))}
      </div>
      {info && info.urls.length > 1 && <p className="text-sm text-gray-500">Aparecen varias direcciones porque el computador tiene más de una red. Usa la del router del food truck (normalmente empieza con 192.168.).</p>}
    </div>
  )
}

function ActiveSessions({ methods }: { methods: PaymentMethodConfig[] }) {
  const { data, error, load } = useEventData()
  const [closing, setClosing] = useState<CashSession | null>(null)

  // Se actualiza solo para ver las ventas de las otras cajas en vivo.
  useEffect(() => {
    if (closing) return
    const t = setInterval(load, 10000)
    return () => clearInterval(t)
  }, [load, closing])

  if (!data) return <div className="p-4 text-center text-gray-500">{error || 'Cargando cajas…'}</div>
  const open = data.sessions.filter((s) => !s.closedAt)
  const closed = data.sessions.filter((s) => s.closedAt)
  const sumOf = (id: string) => summarize(data.sales.filter((x) => x.sessionId === id))

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Cajas abiertas ({open.length})</h2>
        <Button variant="secondary" onClick={load}>
          Actualizar
        </Button>
      </div>
      {error && <Banner kind="error">{error}</Banner>}
      {!open.length && <p className="rounded-2xl bg-white p-5 text-center text-gray-400 shadow-sm">No hay cajas abiertas</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {open.map((c) => {
          const x = sumOf(c.id)
          const flow = cashFlow(c, x, data.moves)
          const line = (label: string, value: string, strong = false) => (
            <div className={`flex justify-between ${strong ? 'font-bold' : ''}`}>
              <span className={strong ? '' : 'text-gray-500'}>{label}</span>
              <span className="tabular-nums">{value}</span>
            </div>
          )
          return (
            <div key={c.id} className="space-y-3 rounded-2xl bg-white p-4 shadow-sm">
              <div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                  <span className="text-lg font-bold">{c.cashRegister}</span>
                </div>
                <div className="text-sm text-gray-500">
                  {c.cashier} · abierta {dateTime(c.openedAt)}
                </div>
              </div>
              <div className="space-y-1 text-sm">
                {line('Ventas', String(x.count))}
                {methodRows(x, methods).map(([label, amount]) => line(label, money(amount)))}
                {line('Total vendido', money(x.income), true)}
                {x.canjeCount > 0 && line(`Canjes (${x.canjeCount})`, money(x.canje))}
                {line('Fondo inicial', money(c.openingCash))}
                {flow.ingresos > 0 && line('Ingresos de efectivo', money(flow.ingresos))}
                {flow.retiros > 0 && line('Retiros de efectivo', `−${money(flow.retiros)}`)}
                {line('Efectivo esperado', money(flow.expected), true)}
              </div>
              <Button variant="danger" className="w-full" onClick={() => setClosing(c)}>
                Cerrar esta caja
              </Button>
            </div>
          )
        })}
      </div>
      {closed.length > 0 && (
        <details className="rounded-2xl bg-white p-4 text-sm shadow-sm">
          <summary className="cursor-pointer font-semibold">Cajas cerradas ({closed.length})</summary>
          <div className="mt-2 divide-y divide-gray-100">
            {closed.map((c) => (
              <div key={c.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span>
                  <b>{c.cashRegister}</b> · {c.cashier} · {time(c.openedAt)}–{time(c.closedAt!)}
                </span>
                <span className="tabular-nums">
                  {money(sumOf(c.id).income)} · dif. {(c.difference || 0) > 0 ? '+' : ''}
                  {money(c.difference || 0)}
                </span>
              </div>
            ))}
          </div>
        </details>
      )}
      {closing && (
        <Modal title={`Cerrar ${closing.cashRegister}`} onClose={() => setClosing(null)}>
          <CloseSession
            embedded
            methods={methods}
            session={closing}
            onClosed={() => {
              setClosing(null)
              load()
            }}
          />
        </Modal>
      )}
    </section>
  )
}

function SettingsTab() {
  const [s, setS] = useState<Settings | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .settings()
      .then(setS)
      .catch((e) => setMsg({ kind: 'error', text: e.message }))
  }, [])

  if (!s) return <div className="p-8 text-center text-gray-500">{msg?.text || 'Cargando…'}</div>
  const p = s.printer
  const setP = (patch: Partial<Settings['printer']>) => setS({ ...s, printer: { ...p, ...patch } })

  const save = async () => {
    setBusy(true)
    try {
      setS(await api.saveSettings(s))
      setMsg({ kind: 'ok', text: 'Ajustes guardados.' })
      return true
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
      return false
    } finally {
      setBusy(false)
    }
  }

  const test = async () => {
    if (!(await save())) return
    setBusy(true)
    try {
      const r = await api.testPrint()
      setPreview(r.text)
      setMsg(r.print.ok ? { kind: 'ok', text: r.print.skipped ? 'Impresora desactivada: abajo ves cómo saldría el ticket.' : 'Ticket de prueba enviado. Revisa que las tildes y el ancho se vean bien.' } : { kind: 'error', text: r.print.error || 'Error al imprimir' })
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-3 sm:p-6">
      <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold">Impresora térmica</h2>
        <Field label="Conexión">
          <select className={inputClass} value={p.mode} onChange={(e) => setP({ mode: e.target.value as Settings['printer']['mode'] })}>
            <option value="none">Sin impresora (solo vista previa)</option>
            <option value="network">Red / WiFi (IP del router) — recomendado</option>
            <option value="windows">USB — impresora instalada en este computador</option>
          </select>
        </Field>
        {p.mode === 'network' && (
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <Field label="IP de la impresora" hint="Sale en el ticket de autoprueba de la impresora.">
                <input className={inputClass} value={p.host} onChange={(e) => setP({ host: e.target.value.trim() })} placeholder="192.168.1.200" />
              </Field>
            </div>
            <Field label="Puerto">
              <input className={inputClass} inputMode="numeric" value={p.port} onChange={(e) => setP({ port: Number(e.target.value.replace(/\D/g, '')) || 9100 })} />
            </Field>
          </div>
        )}
        {p.mode === 'windows' && (
          <Field label="Nombre de la impresora" hint="Windows: nombre compartido (Configuración → Impresoras → la impresora → Propiedades → Compartir), corto y sin espacios, ej: POS. Mac: nombre de la cola de impresión, ej: POS">
            <input className={inputClass} value={p.shareName} onChange={(e) => setP({ shareName: e.target.value.trim() })} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ancho del papel">
            <select className={inputClass} value={p.width} onChange={(e) => setP({ width: Number(e.target.value) })}>
              <option value={48}>80 mm (48 columnas)</option>
              <option value={42}>80 mm (42 columnas)</option>
              <option value={32}>58 mm (32 columnas)</option>
            </select>
          </Field>
          <div className="space-y-2 pt-6">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-5 w-5" checked={p.cut} onChange={(e) => setP({ cut: e.target.checked })} /> Cortar papel
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-5 w-5" checked={p.removeAccents} onChange={(e) => setP({ removeAccents: e.target.checked })} /> Quitar tildes
            </label>
          </div>
        </div>
        <Field label="Texto al pie del ticket">
          <input className={inputClass} value={s.ticketFooter} onChange={(e) => setS({ ...s, ticketFooter: e.target.value })} />
        </Field>
        <Field label="Aviso al final del ticket (después del QR)" hint="Déjalo vacío si no quieres imprimirlo.">
          <input className={inputClass} value={s.ticketDisclaimer} onChange={(e) => setS({ ...s, ticketDisclaimer: e.target.value })} placeholder="No es válido como boleta" maxLength={200} />
        </Field>
        <Button variant="secondary" className="w-full" disabled={busy} onClick={test}>
          🖨 Guardar e imprimir prueba
        </Button>
        {preview && <pre className="overflow-x-auto rounded-xl bg-gray-50 p-3 font-mono text-[11px] leading-tight">{preview}</pre>}
      </section>

      <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-lg font-bold">Publicidad en la comanda</h2>
          <p className="text-sm text-gray-500">Se imprime al pie de cada ticket. Deja vacío lo que no quieras usar.</p>
        </div>
        <Field label="Información del local" hint="Una línea por renglón. La primera sale en negrita.">
          <textarea className={inputClass} rows={4} value={s.storeInfo} onChange={(e) => setS({ ...s, storeInfo: e.target.value })} placeholder={"Pagano's Burger\nAv. Ejemplo 123, Santiago\nDelivery: +56 9 1234 5678"} />
        </Field>
        <Field label="Texto sobre el QR">
          <input className={inputClass} value={s.qrText} onChange={(e) => setS({ ...s, qrText: e.target.value })} placeholder="¡Síguenos en Instagram! @paganosburger" />
        </Field>
        <Field label="Link del QR" hint="Escanea la vista previa con tu celular para comprobar que abre el link correcto.">
          <input className={inputClass} value={s.qrUrl} onChange={(e) => setS({ ...s, qrUrl: e.target.value.trim() })} placeholder="https://instagram.com/paganosburger" inputMode="url" />
        </Field>
        <QrPreview url={s.qrUrl} />
      </section>

      <PaymentMethodsEditor settings={s} onChange={setS} />

      <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold">Seguridad</h2>
        <Field label="PIN de administrador" hint="Se pide para entrar a Admin y para anular ventas. 4 a 12 dígitos.">
          <input className={inputClass} inputMode="numeric" value={s.adminPin} onChange={(e) => setS({ ...s, adminPin: e.target.value.replace(/\D/g, '') })} />
        </Field>
      </section>

      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Button className="w-full py-4" disabled={busy} onClick={save}>
        Guardar ajustes
      </Button>
    </div>
  )
}

const DETAIL_LABEL: Record<PaymentDetail, string> = { none: 'Nada', number: 'N° de operación (teclado numérico)', text: 'Descripción (texto)' }

// Medios de pago: nombre, si es ingreso o canje, qué se pide al cobrar e instrucciones para el cajero.
function PaymentMethodsEditor({ settings: s, onChange }: { settings: Settings; onChange: (s: Settings) => void }) {
  const methods = s.paymentMethods
  const set = (list: PaymentMethodConfig[]) => onChange({ ...s, paymentMethods: list })
  const patch = (id: string, p: Partial<PaymentMethodConfig>) => set(methods.map((m) => (m.id === id ? { ...m, ...p } : m)))
  const move = (i: number, d: number) => {
    const list = [...methods]
    const j = i + d
    if (j < 0 || j >= list.length) return
    ;[list[i], list[j]] = [list[j], list[i]]
    set(list)
  }
  const active = methods.filter((m) => m.active)

  return (
    <section className="space-y-4 rounded-2xl bg-white p-5 shadow-sm">
      <div>
        <h2 className="text-lg font-bold">Medios de pago</h2>
        <p className="text-sm text-gray-500">Aparecen en este orden al cobrar. Los cambios no alteran las ventas ya hechas.</p>
      </div>
      <Field label="Medio de pago por defecto" hint="Viene marcado al cobrar en todas las cajas. Ej: con POS, Cobrar → Enter y listo.">
        <select className={inputClass} value={s.defaultPaymentMethod} onChange={(e) => onChange({ ...s, defaultPaymentMethod: e.target.value })}>
          {active.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </Field>
      {methods.map((m, i) => {
        const isCash = m.id === 'efectivo'
        return (
          <div key={m.id} className={`space-y-3 rounded-xl border p-3 ${m.active ? 'border-gray-200' : 'border-dashed border-gray-300 bg-gray-50'}`}>
            <div className="flex items-center gap-2">
              <input className={`${inputClass} flex-1 font-semibold`} value={m.label} onChange={(e) => patch(m.id, { label: e.target.value })} maxLength={30} placeholder="Nombre" />
              <button onClick={() => move(i, -1)} className="rounded-lg px-2 py-2 text-gray-500 hover:bg-gray-100" aria-label="Subir">
                ↑
              </button>
              <button onClick={() => move(i, 1)} className="rounded-lg px-2 py-2 text-gray-500 hover:bg-gray-100" aria-label="Bajar">
                ↓
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-5 w-5" checked={m.active} onChange={(e) => patch(m.id, { active: e.target.checked })} /> Activo
              </label>
              {isCash ? (
                <span className="text-gray-500">Calcula vuelto y cuenta en el cuadre de caja.</span>
              ) : (
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-5 w-5" checked={m.kind === 'nonIncome'} onChange={(e) => patch(m.id, { kind: e.target.checked ? 'nonIncome' : 'income' })} /> No es ingreso (canje / premio)
                </label>
              )}
            </div>
            {!isCash && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Al cobrar pedir">
                  <select
                    className={inputClass}
                    value={m.detail}
                    onChange={(e) => {
                      const detail = e.target.value as PaymentDetail
                      patch(m.id, { detail, detailLabel: m.detailLabel || (detail === 'number' ? 'N° de operación' : detail === 'text' ? 'Descripción' : ''), detailRequired: detail === 'none' ? false : m.detailRequired })
                    }}
                  >
                    {(Object.keys(DETAIL_LABEL) as PaymentDetail[]).map((d) => (
                      <option key={d} value={d}>
                        {DETAIL_LABEL[d]}
                      </option>
                    ))}
                  </select>
                </Field>
                {m.detail !== 'none' && (
                  <div className="space-y-2">
                    <Field label="Título del campo">
                      <input className={inputClass} value={m.detailLabel} onChange={(e) => patch(m.id, { detailLabel: e.target.value })} maxLength={30} />
                    </Field>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="h-5 w-5" checked={m.detailRequired} onChange={(e) => patch(m.id, { detailRequired: e.target.checked })} /> Obligatorio
                    </label>
                  </div>
                )}
              </div>
            )}
            <Field label="Instrucciones para el cajero (opcional)" hint="Se muestran al elegir este medio. Ej: datos de la cuenta para transferir.">
              <textarea className={inputClass} rows={2} value={m.info} onChange={(e) => patch(m.id, { info: e.target.value })} maxLength={400} />
            </Field>
            {!isCash && (
              <button onClick={() => confirm(`¿Eliminar "${m.label}"? Las ventas ya hechas no cambian.`) && set(methods.filter((x) => x.id !== m.id))} className="text-sm font-semibold text-red-600">
                Eliminar
              </button>
            )}
          </div>
        )
      })}
      <Button
        variant="secondary"
        className="w-full"
        disabled={methods.length >= 12}
        onClick={() => set([...methods, { id: uuid(), label: 'Nuevo medio', kind: 'income', detail: 'none', detailRequired: false, detailLabel: '', info: '', active: true }])}
      >
        + Agregar medio de pago
      </Button>
    </section>
  )
}

function QrPreview({ url }: { url: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    if (!url) return setSrc('')
    let alive = true
    import('qrcode')
      .then((QR) => QR.toDataURL(url, { width: 200, margin: 1 }))
      .then((d) => alive && setSrc(d))
      .catch(() => alive && setSrc(''))
    return () => {
      alive = false
    }
  }, [url])
  if (!src) return null
  return (
    <div className="flex items-center gap-4 rounded-xl bg-gray-50 p-3">
      <img src={src} alt="QR" className="h-32 w-32" />
      <p className="text-sm text-gray-600">Así se verá el QR en la comanda. Guarda y usa “Imprimir prueba” para verlo en papel.</p>
    </div>
  )
}

function DataTab({ eventName }: { eventName: string }) {
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [confirmText, setConfirmText] = useState('')
  const [status, setStatus] = useState<BackupStatus | null>(null)
  const [extraDir, setExtraDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [restoreFile, setRestoreFile] = useState<{ name: string; data: { sales: unknown[]; sessions: unknown[]; menu: { products: unknown[] } } } | null>(null)
  const [restoreConfirm, setRestoreConfirm] = useState('')

  const loadStatus = useCallback(async () => {
    try {
      const st = await api.backupStatus()
      setStatus(st)
      setExtraDir(st.extraDir)
    } catch {}
  }, [])
  useEffect(() => {
    loadStatus()
  }, [loadStatus])

  const run = async (fn: () => Promise<string>) => {
    setBusy(true)
    try {
      setMsg({ kind: 'ok', text: await fn() })
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    } finally {
      setBusy(false)
      loadStatus()
    }
  }

  const downloadJson = () =>
    run(async () => {
      const [menu, sessions, sales, cashMoves] = await Promise.all([api.menu(), api.sessions(), api.sales(), api.cashMoves()])
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), menu, sessions, sales, cashMoves }, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `respaldo_${eventName.replace(/[^\w-]+/g, '_')}_${Date.now()}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      return 'Respaldo descargado en este equipo.'
    })

  const pickRestoreFile = async (file?: File) => {
    setRestoreFile(null)
    setRestoreConfirm('')
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (!Array.isArray(data?.sales) || !Array.isArray(data?.sessions) || !Array.isArray(data?.menu?.products)) throw new Error()
      setRestoreFile({ name: file.name, data })
      setMsg(null)
    } catch {
      setMsg({ kind: 'error', text: `"${file.name}" no es un respaldo de POS Buddy Pocket.` })
    }
  }

  const restore = async () => {
    if (!restoreFile) return
    setBusy(true)
    try {
      const r = await api.restore(restoreFile.data)
      alert(`Respaldo restaurado (${r.sales} ventas). Lo que había antes quedó guardado en ${r.archived}.${r.pinChanged ? '\n\nOjo: el PIN de Admin ahora es el del respaldo.' : ''}\n\nRecarga también las demás cajas.`)
      location.reload()
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
      setBusy(false)
    }
  }

  const extra = status?.extra

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-3 sm:p-6">
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold">Respaldos</h2>
        <p className="text-sm text-gray-600">
          El servidor guarda cada venta al instante, hace un respaldo automático cada 5 minutos y otro al cerrar cada caja.
          {status && (
            <>
              {' '}
              Carpeta de datos: <code className="break-all">{status.dataDir}</code>
            </>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => run(async () => `Respaldo creado: ${(await api.backup()).file}`)}>
            Crear respaldo ahora
          </Button>
          <Button variant="secondary" disabled={busy} onClick={downloadJson}>
            Descargar respaldo (JSON)
          </Button>
        </div>
      </section>
      <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold">Copia extra (pendrive o Google Drive)</h2>
        <p className="text-sm text-gray-600">
          Cada respaldo se copia también a otra carpeta, para no perder nada si se borra o se echa a perder este computador. Quedan en la carpeta <b>{status?.extraFolder || 'POS Buddy Pocket respaldos'}</b> (las últimas 40 copias).
        </p>
        <Field label="Carpeta (del computador servidor)" hint="Ej: E:\ para un pendrive, o G:\Mi unidad para Google Drive. Vacío = sin copia extra.">
          <input className={inputClass} value={extraDir} onChange={(e) => setExtraDir(e.target.value)} placeholder="E:\" maxLength={260} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={busy || !extraDir.trim()}
            onClick={() =>
              run(async () => {
                const st = await api.setExtraBackup(extraDir.trim())
                return `Listo. Se copió un respaldo en ${st.extra.file}`
              })
            }
          >
            Guardar y probar
          </Button>
          {status?.extraDir && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api.setExtraBackup('')
                  return 'Copia extra desactivada.'
                })
              }
            >
              Desactivar
            </Button>
          )}
        </div>
        {status?.extraDir && extra && (
          <Banner kind={extra.error ? 'warn' : 'ok'}>
            {extra.error ? (
              <>
                La última copia a <b>{status.extraDir}</b> falló: {extra.error}. Las ventas siguen guardándose en este computador.
              </>
            ) : extra.at ? (
              <>
                Última copia: {dateTime(extra.at)} en <span className="break-all">{extra.file}</span>
              </>
            ) : (
              <>Copia extra activa en {status.extraDir}.</>
            )}
          </Banner>
        )}
      </section>
      <section className="space-y-3 rounded-2xl border-2 border-amber-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-amber-800">Restaurar un respaldo</h2>
        <p className="text-sm text-gray-600">
          Reemplaza el menú, las ventas, las cajas y los ajustes por los del archivo. Sirve para pasar los datos a un computador nuevo o recuperar desde la copia extra. Lo que hay ahora se guarda antes en la carpeta de respaldos. Acepta <code>db.json</code>, los archivos <code>respaldo-….json</code> y <code>auto-….json</code>, y los descargados con “Descargar respaldo (JSON)”.
        </p>
        <input type="file" accept=".json,application/json" className="block w-full text-sm" onChange={(e) => pickRestoreFile(e.target.files?.[0])} />
        {restoreFile && (
          <>
            <Banner kind="info">
              <b>{restoreFile.name}</b>: {restoreFile.data.menu.products.length} productos, {restoreFile.data.sessions.length} cajas, {restoreFile.data.sales.length} ventas.
            </Banner>
            <Field label="Escribe RESTAURAR para confirmar">
              <input className={inputClass} value={restoreConfirm} onChange={(e) => setRestoreConfirm(e.target.value)} />
            </Field>
            <Button variant="danger" disabled={busy || restoreConfirm !== 'RESTAURAR'} onClick={restore}>
              Restaurar
            </Button>
          </>
        )}
      </section>
      <section className="space-y-3 rounded-2xl border-2 border-red-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-red-700">Reiniciar ventas para un evento nuevo</h2>
        <p className="text-sm text-gray-600">
          Usar <b>después del ensayo</b> o al terminar un evento (exporta el Excel antes). Archiva todas las ventas y cajas en la carpeta de respaldos, deja el contador de pedidos en #1 y conserva el menú y los ajustes. Las cajas abiertas quedarán inválidas.
        </p>
        <Field label='Escribe REINICIAR para confirmar'>
          <input className={inputClass} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
        </Field>
        <Button
          variant="danger"
          disabled={confirmText !== 'REINICIAR'}
          onClick={() =>
            run(async () => {
              const r = await api.reset()
              setConfirmText('')
              return `Listo. Ventas anteriores archivadas en ${r.archived}. Recarga las cajas.`
            })
          }
        >
          Reiniciar ventas
        </Button>
      </section>
    </div>
  )
}
