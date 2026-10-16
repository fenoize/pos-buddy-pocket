// Helpers de medios de pago y productos compartidos por el servidor y los tickets.
// Cada venta guarda una copia del medio de pago (paymentLabel / paymentKind), así los reportes no cambian
// si después se edita la configuración. Las ventas de versiones anteriores no la tienen: se deduce del id.
const LEGACY_LABEL = { pos: 'POS (tarjeta)', efectivo: 'Efectivo', transferencia: 'Transferencia', canje: 'Canje / Premio' }

export const saleKind = (sale) => sale.paymentKind || (sale.paymentMethod === 'efectivo' ? 'cash' : sale.paymentMethod === 'canje' ? 'nonIncome' : 'income')
export const saleLabel = (sale) => sale.paymentLabel || LEGACY_LABEL[sale.paymentMethod] || sale.paymentMethod
export const referenceLabel = (sale) => sale.referenceLabel || (sale.paymentMethod === 'canje' ? 'Motivo' : 'N° operación')

// "Bebida lata" + versión "Coca-Cola Zero" → "Bebida lata - Coca-Cola Zero"
export function itemTitle(it) {
  const v = it.modifiers.find((m) => m.type === 'variante')
  return v ? `${it.name} - ${v.name}` : it.name
}

// Canjes y anuladas no son ingreso. byMethod va por nombre del medio de pago; cash = ventas en efectivo.
export function summarize(sales) {
  const s = { count: 0, income: 0, cash: 0, byMethod: {}, canje: 0, canjeCount: 0, voided: 0, voidCount: 0 }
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
export function methodRows(summary, methods) {
  const labels = methods.filter((m) => m.active && m.kind !== 'nonIncome').map((m) => m.label)
  for (const l of Object.keys(summary.byMethod)) if (!labels.includes(l)) labels.push(l)
  return labels.map((label) => [label, summary.byMethod[label] || 0])
}

// Unidades por producto (más vendido primero), separando versiones. Canjes aparte; anuladas no cuentan.
export function byProduct(sales) {
  const map = new Map()
  for (const sale of sales) {
    if (sale.status === 'anulada') continue
    for (const it of sale.items) {
      const name = itemTitle(it)
      const row = map.get(name) || { name, qty: 0, amount: 0, canjeQty: 0 }
      if (saleKind(sale) === 'nonIncome') row.canjeQty += it.qty
      else {
        row.qty += it.qty
        row.amount += it.lineTotal
      }
      map.set(name, row)
    }
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty || b.amount - a.amount)
}
