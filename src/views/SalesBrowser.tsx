import { useMemo, useState } from 'react'
import { money, normalize, time } from '../format'
import { itemTitle, saleLabel } from '../report'
import type { Sale } from '../types'
import { inputClass } from '../ui'

const PAGE = 30
const dayKey = (iso: string) => {
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Lista de ventas con buscador (N° de pedido, cliente, producto, caja), filtro por día y páginas de 30.
export default function SalesBrowser({ sales, onOpen, showCaja = false }: { sales: Sale[]; onOpen: (s: Sale) => void; showCaja?: boolean }) {
  const [query, setQuery] = useState('')
  const [day, setDay] = useState('')
  const [page, setPage] = useState(0)

  const days = useMemo(() => [...new Set(sales.map((s) => dayKey(s.createdAt)))].sort().reverse(), [sales])
  const filtered = useMemo(() => {
    const q = normalize(query).replace(/^#/, '')
    return [...sales]
      .sort((a, b) => (b.number || 0) - (a.number || 0))
      .filter((s) => !day || dayKey(s.createdAt) === day)
      .filter((s) => {
        if (!q) return true
        if (/^\d+$/.test(q)) return String(s.number) === q || String(s.number).startsWith(q) || normalize(s.customerName || '').includes(q)
        return [s.customerName, s.cashRegister, s.cashier, s.reference, ...s.items.map(itemTitle)].some((t) => t && normalize(t).includes(q))
      })
  }, [sales, query, day])

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE))
  const current = Math.min(page, pages - 1)
  const rows = filtered.slice(current * PAGE, current * PAGE + PAGE)
  const reset = () => setPage(0)

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <input
          className={`${inputClass} min-w-48 flex-1`}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            reset()
          }}
          placeholder="🔍  N° de pedido, cliente o producto…"
        />
        <select
          className={`${inputClass} w-auto`}
          value={day}
          onChange={(e) => {
            setDay(e.target.value)
            reset()
          }}
        >
          <option value="">Todas las fechas</option>
          {days.map((d) => (
            <option key={d} value={d}>
              {d.split('-').reverse().join('/')}
            </option>
          ))}
        </select>
      </div>
      <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
        {rows.map((s) => (
          <button key={s.id} onClick={() => onOpen(s)} className="flex w-full items-center gap-3 border-b border-gray-100 px-4 py-2.5 text-left hover:bg-gray-50">
            <span className="w-14 text-lg font-bold tabular-nums">#{s.number}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">
                {s.customerName && <b>{s.customerName} · </b>}
                {s.items.map((i) => `${i.qty}× ${itemTitle(i)}`).join(', ')}
              </span>
              <span className="text-xs text-gray-500">
                {time(s.createdAt)} · {saleLabel(s)}
                {showCaja && ` · ${s.cashRegister}`}
                {s.offline && ' · 📴 sin conexión'}
              </span>
            </span>
            <span className={`text-right font-bold tabular-nums ${s.status === 'anulada' ? 'text-red-600 line-through' : ''}`}>{money(s.total)}</span>
          </button>
        ))}
        {!rows.length && <p className="p-8 text-center text-gray-400">{sales.length ? 'Sin resultados' : 'Todavía no hay ventas'}</p>}
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <button className="rounded-xl bg-white px-4 py-2.5 font-semibold shadow-sm disabled:opacity-40" disabled={current === 0} onClick={() => setPage(current - 1)}>
            ← Anterior
          </button>
          <span className="text-gray-600">
            Página {current + 1} de {pages} · {filtered.length} pedidos
          </span>
          <button className="rounded-xl bg-white px-4 py-2.5 font-semibold shadow-sm disabled:opacity-40" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
            Siguiente →
          </button>
        </div>
      )}
    </div>
  )
}
