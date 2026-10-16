import { useCallback, useEffect, useState } from 'react'
import { api, uuid } from '../api'
import { offlineQueue } from '../offline'
import { dateTime, money, parseAmount, time } from '../format'
import { byProduct, cashFlow, methodRows, summarize } from '../report'
import type { CashMove, CashSession, PaymentMethodConfig, PrintResult, Sale } from '../types'
import { Banner, Button, Field, inputClass } from '../ui'

// embedded: dentro de un modal (Admin → Cajas cierra cajas de otros equipos).
export default function CloseSession({ session, methods, onClosed, embedded }: { session: CashSession; methods: PaymentMethodConfig[]; onClosed: () => void; embedded?: boolean }) {
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [moves, setMoves] = useState<CashMove[]>([])
  const [counted, setCounted] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ session: CashSession; print: PrintResult } | null>(null)

  const load = useCallback(async () => {
    try {
      const [s, m] = await Promise.all([api.sales(session.id), api.cashMoves(session.id)])
      setSales(s)
      setMoves(m)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [session.id])

  useEffect(() => {
    load()
  }, [load])

  if (!sales) return <div className="p-8 text-center text-gray-500">{error || 'Cargando…'}</div>

  const sum = summarize(sales)
  const products = byProduct(sales)
  const flow = cashFlow(session, sum, moves)
  const unsynced = offlineQueue().filter((s) => s.sessionId === session.id).length
  const expected = flow.expected
  const countedValue = parseAmount(counted)
  const diff = countedValue - expected

  const close = async () => {
    if (!confirm(`¿Cerrar ${session.cashRegister}? Después no se podrá vender en esta caja.`)) return
    setBusy(true)
    setError('')
    try {
      setDone(await api.closeSession(session.id, countedValue, notes.trim()))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  if (done) {
    const d = done.session.difference || 0
    return (
      <div className={embedded ? '' : 'mx-auto max-w-md space-y-4 p-4 sm:p-8'}>
        <div className="space-y-3 rounded-2xl bg-white p-6 text-center shadow-sm">
          <div className="text-4xl">✅</div>
          <h1 className="text-xl font-bold">{done.session.cashRegister} cerrada</h1>
          <div className="text-gray-600">Total vendido: {money(sum.income)}</div>
          <div className={`text-2xl font-bold ${d === 0 ? 'text-emerald-700' : 'text-red-700'}`}>Diferencia: {d > 0 ? '+' : ''}{money(d)}</div>
          {products[0] && (
            <div className="text-sm text-gray-600">
              Más vendido: <b>{products[0].name}</b> ({products[0].qty})
            </div>
          )}
          {!done.print.ok && <Banner kind="warn">No se imprimió el comprobante de cierre: {done.print.error}</Banner>}
          <Button className="w-full" onClick={onClosed}>
            Listo
          </Button>
        </div>
      </div>
    )
  }

  const row = (label: string, value: string, strong = false) => (
    <div className={`flex justify-between py-1.5 ${strong ? 'font-bold' : ''}`}>
      <span className={strong ? '' : 'text-gray-600'}>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )

  return (
    <div className={embedded ? 'space-y-4' : 'mx-auto h-full max-w-md space-y-4 overflow-y-auto p-4 sm:p-8'}>
      <div className="rounded-2xl bg-white p-5 shadow-sm">
        {!embedded && <h1 className="text-xl font-bold">{session.cashRegister}</h1>}
        <p className="mb-3 text-sm text-gray-500">
          {session.cashier} · abierta {dateTime(session.openedAt)}
        </p>
        <div className="divide-y divide-gray-100">
          {row('N° de ventas', String(sum.count))}
          {methodRows(sum, methods).map(([label, amount]) => row(label, money(amount)))}
          {row('Total vendido', money(sum.income), true)}
          {row(`Canjes / premios (${sum.canjeCount})`, money(sum.canje))}
          {row(`Anuladas (${sum.voidCount})`, money(sum.voided))}
        </div>
      </div>

      <CashMoves session={session} moves={moves} available={expected} onAdded={load} />

      <ProductsSold products={products} />

      <div className="space-y-4 rounded-2xl bg-white p-5 shadow-sm">
        <div className="divide-y divide-gray-100">
          {row('Fondo inicial', money(session.openingCash))}
          {row('+ Ventas en efectivo', money(sum.cash))}
          {flow.ingresos > 0 && row('+ Ingresos de efectivo', money(flow.ingresos))}
          {flow.retiros > 0 && row('− Retiros de efectivo', money(flow.retiros))}
          {row('Efectivo esperado en caja', money(expected), true)}
        </div>
        <Field label="Efectivo contado">
          <input className={`${inputClass} text-xl font-bold`} inputMode="numeric" value={counted ? money(countedValue) : ''} onChange={(e) => setCounted(e.target.value)} placeholder="$0" />
        </Field>
        {counted !== '' && (
          <div className={`rounded-xl px-4 py-3 text-center font-bold ${diff === 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}>
            {diff === 0 ? 'Cuadra perfecto' : diff > 0 ? `Sobran ${money(diff)}` : `Faltan ${money(-diff)}`}
          </div>
        )}
        <Field label="Notas (opcional)">
          <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {error && <Banner kind="error">{error}</Banner>}
        {unsynced > 0 && <Banner kind="warn">Esta caja tiene {unsynced} venta(s) sin conexión que aún no se suben al servidor. Espera a que vuelva la conexión antes de cerrar (📤 arriba).</Banner>}
        <Button variant="danger" className="w-full py-4 text-lg" disabled={counted === '' || busy || unsynced > 0} onClick={close}>
          Cerrar caja
        </Button>
      </div>
    </div>
  )
}

export function ProductsSold({ products }: { products: ReturnType<typeof byProduct> }) {
  const units = products.reduce((a, p) => a + p.qty, 0)
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm">
      <h2 className="mb-2 font-bold">Productos vendidos</h2>
      {products.length ? (
        <div className="divide-y divide-gray-100 text-sm">
          {products.map((p, i) => (
            <div key={p.name} className="flex items-center gap-2 py-1.5">
              <span className="w-6 text-gray-400 tabular-nums">{i + 1}.</span>
              <span className="min-w-0 flex-1">
                {p.name}
                {p.canjeQty > 0 && <span className="text-gray-400"> · +{p.canjeQty} canje</span>}
              </span>
              <span className="w-10 text-right font-bold tabular-nums">{p.qty}</span>
              <span className="w-20 text-right tabular-nums text-gray-600">{money(p.amount)}</span>
            </div>
          ))}
          <div className="flex justify-between pt-2 font-bold">
            <span>Unidades</span>
            <span className="tabular-nums">{units}</span>
          </div>
        </div>
      ) : (
        <p className="text-sm text-gray-400">Sin ventas</p>
      )}
    </div>
  )
}

// Retiros (sacar billetes para no acumular en caja) e ingresos (sumar sencillo) durante el evento.
function CashMoves({ session, moves, available, onAdded }: { session: CashSession; moves: CashMove[]; available: number; onAdded: () => Promise<void> }) {
  const [form, setForm] = useState<{ id: string; type: CashMove['type'] } | null>(null)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'error' | 'warn'; text: string } | null>(null)
  const value = parseAmount(amount)

  const start = (type: CashMove['type']) => {
    setForm({ id: uuid(), type })
    setAmount('')
    setReason('')
    setMsg(null)
  }

  const save = async () => {
    if (!form || value <= 0) return
    setBusy(true)
    setMsg(null)
    try {
      await api.addCashMove({ id: form.id, sessionId: session.id, type: form.type, amount: value, reason: reason.trim() || undefined })
      await onAdded()
      setForm(null)
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 rounded-2xl bg-white p-5 shadow-sm">
      <div>
        <h2 className="font-bold">Retiros e ingresos de efectivo</h2>
        <p className="text-sm text-gray-500">Para sacar billetes durante el evento o sumar sencillo. El cierre los descuenta solo.</p>
      </div>
      {moves.length > 0 && (
        <div className="divide-y divide-gray-100 text-sm">
          {moves.map((m) => (
            <div key={m.id} className="flex items-center gap-2 py-1.5">
              <span className="w-12 text-gray-500">{time(m.createdAt)}</span>
              <span className={`font-semibold ${m.type === 'retiro' ? 'text-red-700' : 'text-emerald-700'}`}>{m.type === 'retiro' ? 'Retiro' : 'Ingreso'}</span>
              <span className="min-w-0 flex-1 truncate text-gray-500">{m.reason}</span>
              <span className="font-bold tabular-nums">
                {m.type === 'retiro' ? '−' : '+'}
                {money(m.amount)}
              </span>
            </div>
          ))}
        </div>
      )}
      {form ? (
        <div className="space-y-3 rounded-xl bg-gray-50 p-3">
          <div className="font-semibold">{form.type === 'retiro' ? `Retiro (hay ${money(available)} en caja)` : 'Ingreso de efectivo'}</div>
          <input className={`${inputClass} text-xl font-bold`} inputMode="numeric" value={amount ? money(value) : ''} onChange={(e) => setAmount(e.target.value)} placeholder="$0" autoFocus />
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={form.type === 'retiro' ? 'Motivo (ej: retiro a caja fuerte, entregado a Diego)' : 'Motivo (ej: más sencillo)'} maxLength={120} />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setForm(null)} disabled={busy}>
              Cancelar
            </Button>
            <Button variant={form.type === 'retiro' ? 'danger' : 'success'} onClick={save} disabled={busy || value <= 0}>
              {busy ? 'Guardando…' : `Registrar ${form.type}`}
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => start('retiro')}>
            − Retiro
          </Button>
          <Button variant="secondary" onClick={() => start('ingreso')}>
            + Ingreso
          </Button>
        </div>
      )}
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
    </div>
  )
}
