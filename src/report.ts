import { dateTime, time } from './format'
import type { CashMove, CashSession, PaymentMethodConfig, Sale, SaleItem } from './types'

// Misma lógica que server/payments.mjs. Cada venta guarda una copia de su medio de pago (paymentLabel / paymentKind);
// las ventas de versiones anteriores no la tienen y se deduce del id.
const LEGACY_LABEL: Record<string, string> = { pos: 'POS (tarjeta)', efectivo: 'Efectivo', transferencia: 'Transferencia', canje: 'Canje / Premio' }

export const saleKind = (s: Sale) => s.paymentKind || (s.paymentMethod === 'efectivo' ? 'cash' : s.paymentMethod === 'canje' ? 'nonIncome' : 'income')
export const saleLabel = (s: Sale) => s.paymentLabel || LEGACY_LABEL[s.paymentMethod] || s.paymentMethod
export const referenceLabel = (s: Sale) => s.referenceLabel || (s.paymentMethod === 'canje' ? 'Motivo' : 'N° operación')

// "Bebida lata" + versión "Coca-Cola Zero" → "Bebida lata - Coca-Cola Zero"
export function itemTitle(it: Pick<SaleItem, 'name' | 'modifiers'>) {
  const v = it.modifiers.find((m) => m.type === 'variante')
  return v ? `${it.name} - ${v.name}` : it.name
}

export type Summary = { count: number; income: number; cash: number; byMethod: Partial<Record<string, number>>; canje: number; canjeCount: number; voided: number; voidCount: number }

// Canjes y anuladas no son ingreso. byMethod va por nombre del medio de pago; cash = ventas en efectivo.
export function summarize(sales: Sale[]): Summary {
  const s: Summary = { count: 0, income: 0, cash: 0, byMethod: {}, canje: 0, canjeCount: 0, voided: 0, voidCount: 0 }
  for (const sale of sales) {
    const kind = saleKind(sale)
    if (sale.status === 'anulada') {
      s.voided += sale.total
      s.voidCount++
    } else if (kind === 'nonIncome') {
      s.canje += sale.total
      s.canjeCount++
    } else {
      s.count++
      s.income += sale.total
      if (kind === 'cash') s.cash += sale.total
      const label = saleLabel(sale)
      s.byMethod[label] = (s.byMethod[label] || 0) + sale.total
    }
  }
  return s
}

// Filas "medio de pago → monto": primero los medios configurados (aunque estén en $0), después los que ya no existen.
export function methodRows(summary: Summary, methods: PaymentMethodConfig[]): [string, number][] {
  const labels = methods.filter((m) => m.active && m.kind !== 'nonIncome').map((m) => m.label)
  for (const l of Object.keys(summary.byMethod)) if (!labels.includes(l)) labels.push(l)
  return labels.map((label) => [label, summary.byMethod[label] || 0])
}

// Igual que expectedCashOf() del servidor: fondo + ventas en efectivo + ingresos − retiros.
export function cashFlow(session: CashSession, summary: Summary, moves: CashMove[]) {
  const own = moves.filter((m) => m.sessionId === session.id)
  const ingresos = own.filter((m) => m.type === 'ingreso').reduce((a, m) => a + m.amount, 0)
  const retiros = own.filter((m) => m.type === 'retiro').reduce((a, m) => a + m.amount, 0)
  return { ingresos, retiros, expected: session.openingCash + summary.cash + ingresos - retiros }
}

// Unidades por producto (más vendido primero), separando versiones. Canjes aparte; anuladas no cuentan.
export function byProduct(sales: Sale[]) {
  const map = new Map<string, { name: string; qty: number; amount: number; canjeQty: number }>()
  for (const s of sales) {
    if (s.status === 'anulada') continue
    for (const it of s.items) {
      const name = itemTitle(it)
      const row = map.get(name) || { name, qty: 0, amount: 0, canjeQty: 0 }
      if (saleKind(s) === 'nonIncome') row.canjeQty += it.qty
      else {
        row.qty += it.qty
        row.amount += it.lineTotal
      }
      map.set(name, row)
    }
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty || b.amount - a.amount)
}

export function byHour(sales: Sale[]) {
  const map = new Map<string, { hour: string; count: number; amount: number }>()
  for (const s of sales) {
    if (s.status === 'anulada' || saleKind(s) === 'nonIncome') continue
    const hour = time(s.createdAt).slice(0, 2) + ':00'
    const row = map.get(hour) || { hour, count: 0, amount: 0 }
    row.count++
    row.amount += s.total
    map.set(hour, row)
  }
  return [...map.values()].sort((a, b) => a.hour.localeCompare(b.hour))
}

export function bySession(sessions: CashSession[], sales: Sale[]) {
  return sessions.map((session) => ({ session, summary: summarize(sales.filter((s) => s.sessionId === session.id)) }))
}

export async function exportExcel(eventName: string, sessions: CashSession[], sales: Sale[], moves: CashMove[], methods: PaymentMethodConfig[]) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const sorted = [...sales].sort((a, b) => (a.number || 0) - (b.number || 0))
  const income = (s: Sale) => (s.status === 'anulada' || saleKind(s) === 'nonIncome' ? 0 : s.total)

  const ventas = sorted.map((s) => ({
    'N° pedido': s.number,
    Nombre: s.customerName || '',
    Fecha: dateTime(s.createdAt),
    Caja: s.cashRegister,
    Cajero: s.cashier,
    Productos: s.items.map((i) => `${i.qty} x ${itemTitle(i)}`).join(', '),
    Total: s.total,
    'Medio de pago': saleLabel(s),
    'Ingreso real': income(s),
    Recibido: s.cashReceived ?? '',
    Vuelto: s.change ?? '',
    'N° operación / motivo': s.reference || '',
    Estado: s.status,
    'Motivo anulación': s.voidReason || '',
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ventas), 'Ventas')

  const detalle = sorted.flatMap((s) =>
    s.items.map((it) => ({
      'N° pedido': s.number,
      Nombre: s.customerName || '',
      Fecha: dateTime(s.createdAt),
      Caja: s.cashRegister,
      Producto: it.name,
      Versión: it.modifiers.find((m) => m.type === 'variante')?.name || '',
      Cantidad: it.qty,
      'Precio unitario': it.unitPrice,
      Quitar: it.modifiers.filter((m) => m.type === 'quitar').map((m) => m.name).join(', '),
      Agregar: it.modifiers.filter((m) => m.type === 'agregar').map((m) => `${m.name} (+${m.price})`).join(', '),
      Nota: it.note || '',
      'Total línea': it.lineTotal,
      'Medio de pago': saleLabel(s),
      Estado: s.status,
    })),
  )
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detalle), 'Detalle')

  const sum = summarize(sales)
  const resumen: (string | number)[][] = [
    [eventName],
    [],
    ['RESUMEN', ''],
    ['Total vendido (ingreso real)', sum.income],
    ['N° de ventas', sum.count],
    ['Ticket promedio', sum.count ? Math.round(sum.income / sum.count) : 0],
    ['Canjes / premios (no es ingreso)', sum.canje],
    ['N° canjes', sum.canjeCount],
    ['Anuladas', sum.voided],
    ['N° anuladas', sum.voidCount],
    [],
    ['POR MEDIO DE PAGO', 'Monto'],
    ...methodRows(sum, methods),
    [],
    ['POR PRODUCTO', 'Cantidad', 'Monto', 'Canjes (cant.)'],
    ...byProduct(sales).map((p) => [p.name, p.qty, p.amount, p.canjeQty]),
    [],
    ['POR HORA', 'Ventas', 'Monto'],
    ...byHour(sales).map((h) => [h.hour, h.count, h.amount]),
  ]
  const wsResumen = XLSX.utils.aoa_to_sheet(resumen)
  wsResumen['!cols'] = [{ wch: 34 }, { wch: 14 }, { wch: 14 }, { wch: 14 }]
  XLSX.utils.book_append_sheet(wb, wsResumen, 'Resumen')

  const cajas = bySession(sessions, sales).map(({ session: c, summary: s }) => {
    const flow = cashFlow(c, s, moves)
    return {
      Caja: c.cashRegister,
      Cajero: c.cashier,
      Apertura: dateTime(c.openedAt),
      Cierre: c.closedAt ? dateTime(c.closedAt) : 'ABIERTA',
      'Fondo inicial': c.openingCash,
      Ventas: s.count,
      'Total vendido': s.income,
      ...Object.fromEntries(methodRows(s, methods)),
      Canjes: s.canje,
      Anuladas: s.voided,
      'Ingresos de efectivo': flow.ingresos,
      'Retiros de efectivo': flow.retiros,
      'Efectivo esperado': flow.expected,
      'Efectivo contado': c.countedCash ?? '',
      Diferencia: c.difference ?? '',
      Notas: c.closeNotes || '',
    }
  })
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cajas), 'Cajas')

  const caja = new Map(sessions.map((c) => [c.id, c]))
  const movimientos = moves.map((m) => ({
    Fecha: dateTime(m.createdAt),
    Caja: caja.get(m.sessionId)?.cashRegister || '',
    Cajero: caja.get(m.sessionId)?.cashier || '',
    Tipo: m.type === 'retiro' ? 'Retiro' : 'Ingreso',
    Monto: m.amount,
    Motivo: m.reason || '',
  }))
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(movimientos.length ? movimientos : [{ Fecha: 'Sin retiros ni ingresos' }]), 'Retiros e ingresos')

  const d = new Date()
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
  XLSX.writeFile(wb, `ventas_${eventName.replace(/[^\w-]+/g, '_')}_${stamp}.xlsx`)
}
