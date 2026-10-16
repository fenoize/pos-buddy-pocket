import { useEffect, useState } from 'react'
import { api, uuid } from '../api'
import { dateTime, money, parseAmount } from '../format'
import type { CashSession } from '../types'
import { Banner, Button, Field, inputClass } from '../ui'

export default function OpenSession({ onOpened, onAdmin }: { onOpened: (s: CashSession) => void; onAdmin: () => void }) {
  const [openSessions, setOpenSessions] = useState<CashSession[]>([])
  const [cashRegister, setCashRegister] = useState('')
  const [cashier, setCashier] = useState('')
  const [openingCash, setOpeningCash] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .sessions()
      .then((all) => {
        setOpenSessions(all.filter((s) => !s.closedAt))
        setCashRegister((v) => v || `Caja ${all.length + 1}`)
      })
      .catch((e) => setError(e.message))
  }, [])

  const open = async () => {
    setBusy(true)
    setError('')
    try {
      onOpened(await api.openSession({ id: uuid(), cashRegister: cashRegister.trim(), cashier: cashier.trim(), openingCash: parseAmount(openingCash) }))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-6 p-4 sm:p-8">
      <form
        className="space-y-4 rounded-2xl bg-white p-5 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault()
          open()
        }}
      >
        <h1 className="text-xl font-bold">Abrir caja</h1>
        <Field label="Nombre de la caja">
          <input className={inputClass} value={cashRegister} onChange={(e) => setCashRegister(e.target.value)} placeholder="Caja 1" />
        </Field>
        <Field label="Cajero/a">
          <input className={inputClass} value={cashier} onChange={(e) => setCashier(e.target.value)} placeholder="Tu nombre" autoFocus />
        </Field>
        <Field label="Fondo inicial en efectivo" hint="El sencillo con que parte la caja.">
          <input className={inputClass} inputMode="numeric" value={openingCash ? money(parseAmount(openingCash)) : ''} onChange={(e) => setOpeningCash(e.target.value)} placeholder="$0" />
        </Field>
        {error && <Banner kind="error">{error}</Banner>}
        <Button className="w-full py-4 text-lg" disabled={busy || !cashRegister.trim() || !cashier.trim()}>
          Abrir caja
        </Button>
      </form>

      {openSessions.length > 0 && (
        <div className="space-y-2 rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="font-bold">Cajas abiertas</h2>
          <p className="text-sm text-gray-500">Si este equipo se reinició o se cerró el navegador, retoma tu caja aquí.</p>
          {openSessions.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate font-semibold">{s.cashRegister}</div>
                <div className="truncate text-sm text-gray-500">
                  {s.cashier} · desde {dateTime(s.openedAt)}
                </div>
              </div>
              <Button variant="secondary" onClick={() => onOpened(s)}>
                Retomar
              </Button>
            </div>
          ))}
        </div>
      )}

      <button onClick={onAdmin} className="w-full py-2 text-sm font-semibold text-gray-500 underline">
        Administración (menú, reportes, impresora)
      </button>
    </div>
  )
}
