// Ventas sin conexión: si el servidor no responde, la caja guarda la venta en este equipo y sigue vendiendo.
// Al volver la conexión se suben solas (sin imprimir); la caja principal decide si imprimir la comanda.
import { api, ApiError, local } from './api'
import type { Sale } from './types'

const QUEUE_KEY = 'pbp.offlineQueue'
const SEQ_KEY = 'pbp.offlineSeq'
const EVENT = 'pbp-offline-queue'

export const offlineQueue = () => local.get<Sale[]>(QUEUE_KEY) || []

function save(queue: Sale[]) {
  local.set(QUEUE_KEY, queue)
  window.dispatchEvent(new Event(EVENT))
}

export function onQueueChange(fn: () => void) {
  window.addEventListener(EVENT, fn)
  return () => window.removeEventListener(EVENT, fn)
}

// Guarda la venta y devuelve su código provisorio (SC-1, SC-2…) para avisarle a cocina.
export function saveOffline(sale: Sale): Sale {
  const queue = offlineQueue()
  const existing = queue.find((s) => s.id === sale.id)
  if (existing) return existing
  const seq = (local.get<number>(SEQ_KEY) || 0) + 1
  local.set(SEQ_KEY, seq)
  const saved = { ...sale, offline: true, localCode: `SC-${seq}` }
  save([...queue, saved])
  return saved
}

export function discardOffline(id: string) {
  save(offlineQueue().filter((s) => s.id !== id))
}

let syncing = false

// Sube las ventas pendientes en orden. Se detiene si se vuelve a cortar la conexión.
export async function syncOffline() {
  if (syncing) return
  syncing = true
  try {
    for (const sale of offlineQueue()) {
      try {
        const { localCode, syncError, ...body } = sale
        void syncError
        await api.createSale({ ...body, offline: true, reference: body.reference, customerName: body.customerName || localCode })
        save(offlineQueue().filter((s) => s.id !== sale.id))
      } catch (e) {
        const err = e as ApiError
        if (err.status === 0 || err.status >= 500) break // sigue sin conexión: reintentar después
        // El servidor la rechazó (ej: la caja ya estaba cerrada): queda a la vista para resolverla a mano.
        save(offlineQueue().map((s) => (s.id === sale.id ? { ...s, syncError: err.message } : s)))
      }
    }
  } finally {
    syncing = false
  }
}
