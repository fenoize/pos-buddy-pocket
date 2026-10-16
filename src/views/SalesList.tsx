import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { money, time } from '../format'
import { itemTitle, referenceLabel, saleKind, saleLabel, summarize } from '../report'
import type { CashSession, Sale } from '../types'
import { Banner, Button, Field, inputClass, Modal, PinPrompt, Stat } from '../ui'
import SalesBrowser from './SalesBrowser'

export default function SalesList({ session }: { session: CashSession }) {
  const [sales, setSales] = useState<Sale[]>([])
  const [error, setError] = useState('')
  const [open, setOpen] = useState<Sale | null>(null)

  const load = useCallback(() => {
    api
      .sales(session.id)
      .then((s) => {
        setSales(s)
        setError('')
      })
      .catch((e) => setError(e.message))
  }, [session.id])

  useEffect(load, [load])

  const sum = summarize(sales)

  return (
    <div className="mx-auto h-full max-w-3xl space-y-4 overflow-y-auto p-3 sm:p-6">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Ventas" value={String(sum.count)} />
        <Stat label="Total vendido" value={money(sum.income)} />
        <Stat label="Efectivo" value={money(sum.cash)} />
        <Stat label="Otros medios" value={money(sum.income - sum.cash)} />
      </div>
      {error && <Banner kind="error">{error}</Banner>}
      <SalesBrowser sales={sales} onOpen={setOpen} />
      <Button variant="secondary" className="w-full" onClick={load}>
        Actualizar
      </Button>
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

export function SaleDetail({ sale, onClose, onChanged }: { sale: Sale; onClose: () => void; onChanged: () => void }) {
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [step, setStep] = useState<'view' | 'pin' | 'void'>('view')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const reprint = async () => {
    setBusy(true)
    try {
      const { print } = await api.reprint(sale.id)
      setMsg(print.ok ? { kind: 'ok', text: print.skipped ? 'Impresora desactivada (Admin → Impresora).' : 'Ticket reimpreso.' } : { kind: 'error', text: print.error || 'Error al imprimir' })
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const doVoid = async () => {
    setBusy(true)
    try {
      await api.voidSale(sale.id, reason.trim())
      onChanged()
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
      setBusy(false)
    }
  }

  if (step === 'pin') return <PinPrompt title="PIN para anular" onOk={() => setStep('void')} onCancel={() => setStep('view')} />

  return (
    <Modal title={`Pedido #${sale.number}${sale.customerName ? ` · ${sale.customerName}` : ''}`} onClose={onClose}>
      <div className="space-y-4">
        {sale.status === 'anulada' && <Banner kind="error">ANULADA: {sale.voidReason}</Banner>}
        <div className="text-sm text-gray-500">
          {time(sale.createdAt)} · {sale.cashRegister} · {sale.cashier}
        </div>
        <div className="divide-y divide-gray-100 rounded-xl border border-gray-200">
          {sale.items.map((it, i) => (
            <div key={i} className="flex justify-between gap-3 px-3 py-2">
              <div>
                <div className="font-semibold">
                  {it.qty} × {itemTitle(it)}
                </div>
                {it.modifiers.filter((m) => m.type !== 'variante').map((m) => (
                  <div key={m.name} className="text-sm text-gray-600">
                    {m.type === 'quitar' ? '– ' : '+ '}
                    {m.name}
                  </div>
                ))}
                {it.note && <div className="text-sm italic text-gray-500">“{it.note}”</div>}
              </div>
              <div className="font-semibold tabular-nums">{money(it.lineTotal)}</div>
            </div>
          ))}
        </div>
        <div className="space-y-1 text-sm">
          <Row label="Total" value={money(sale.total)} bold />
          <Row label="Medio de pago" value={saleLabel(sale)} />
          {saleKind(sale) === 'cash' && (
            <>
              <Row label="Recibido" value={money(sale.cashReceived)} />
              <Row label="Vuelto" value={money(sale.change)} />
            </>
          )}
          {sale.reference && <Row label={referenceLabel(sale)} value={sale.reference} />}
        </div>
        {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
        {step === 'void' ? (
          <div className="space-y-3 rounded-xl bg-red-50 p-3">
            <Field label="Motivo de la anulación">
              <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus placeholder="Ej: error de digitación" />
            </Field>
            <Button variant="danger" className="w-full" disabled={!reason.trim() || busy} onClick={doVoid}>
              Confirmar anulación
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" disabled={busy} onClick={reprint}>
              Reimprimir
            </Button>
            {sale.status !== 'anulada' && (
              <Button variant="danger" className="flex-1" onClick={() => setStep('pin')}>
                Anular
              </Button>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? 'text-base font-bold' : ''}`}>
      <span className="text-gray-600">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}
