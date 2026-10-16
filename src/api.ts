import type { BackupStatus, CashMove, CashSession, Config, Health, Info, Menu, PrintResult, Product, Sale, Settings } from './types'

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

let adminPin = ''
export const setAdminPin = (pin: string) => (adminPin = pin)

async function request<T>(method: string, path: string, body?: unknown, opts: { admin?: boolean; timeoutMs?: number } = {}): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10000)
  try {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(opts.admin ? { 'x-admin-pin': adminPin } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
      cache: 'no-store',
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new ApiError(data.error || `Error ${res.status}`, res.status)
    return data as T
  } catch (err) {
    if (err instanceof ApiError) throw err
    throw new ApiError('Sin conexión con el servidor (revisa el WiFi)', 0)
  } finally {
    clearTimeout(timer)
  }
}

export const api = {
  health: (sessionId?: string) => request<Health>('GET', `/api/health${sessionId ? `?session=${encodeURIComponent(sessionId)}` : ''}`, undefined, { timeoutMs: 4000 }),
  info: () => request<Info>('GET', '/api/info'),
  config: () => request<Config>('GET', '/api/config'),
  menu: () => request<Menu>('GET', '/api/menu'),
  saveMenu: (menu: Menu) => request<Menu>('PUT', '/api/menu', menu, { admin: true }),
  verifyPin: (pin: string) => request<{ ok: boolean }>('POST', '/api/admin/verify', { pin }),
  settings: () => request<Settings>('GET', '/api/settings', undefined, { admin: true }),
  saveSettings: (s: Settings) => request<Settings>('PUT', '/api/settings', s, { admin: true }),
  testPrint: () => request<{ print: PrintResult; text: string }>('POST', '/api/print/test', {}, { admin: true, timeoutMs: 20000 }),
  sessions: () => request<CashSession[]>('GET', '/api/sessions'),
  openSession: (s: Pick<CashSession, 'id' | 'cashRegister' | 'cashier' | 'openingCash'>) => request<CashSession>('POST', '/api/sessions', s),
  closeSession: (id: string, countedCash: number, closeNotes: string) =>
    request<{ session: CashSession; print: PrintResult }>('POST', `/api/sessions/${id}/close`, { countedCash, closeNotes }, { timeoutMs: 20000 }),
  sales: (sessionId?: string) => request<Sale[]>('GET', sessionId ? `/api/sales?sessionId=${encodeURIComponent(sessionId)}` : '/api/sales'),
  createSale: (sale: Sale) => request<{ sale: Sale; print: PrintResult }>('POST', '/api/sales', sale, { timeoutMs: 20000 }),
  voidSale: (id: string, reason: string) => request<Sale>('POST', `/api/sales/${id}/void`, { reason }, { admin: true }),
  reprint: (id: string) => request<{ print: PrintResult }>('POST', `/api/sales/${id}/print`, {}, { timeoutMs: 20000 }),
  ticketText: (id: string) => request<{ text: string }>('GET', `/api/sales/${id}/ticket`),
  setSoldOut: (productId: string, soldOut: boolean) => request<Product>('POST', `/api/products/${productId}/soldout`, { soldOut }),
  cashMoves: (sessionId?: string) => request<CashMove[]>('GET', sessionId ? `/api/cash-moves?sessionId=${encodeURIComponent(sessionId)}` : '/api/cash-moves'),
  addCashMove: (move: Omit<CashMove, 'createdAt'>) => request<{ move: CashMove }>('POST', '/api/cash-moves', move, { timeoutMs: 20000 }),
  printSummary: () => request<{ print: PrintResult; text: string }>('POST', '/api/print/summary', {}, { admin: true, timeoutMs: 20000 }),
  offlinePending: () => request<Sale[]>('GET', '/api/offline-pending'),
  markHandled: (id: string) => request<Sale>('POST', `/api/sales/${id}/handled`, {}),
  backup: () => request<{ file: string; folder: string }>('POST', '/api/backup', {}, { admin: true }),
  backupStatus: () => request<BackupStatus>('GET', '/api/backup/status', undefined, { admin: true }),
  setExtraBackup: (dir: string) => request<BackupStatus>('PUT', '/api/backup/extra', { dir }, { admin: true, timeoutMs: 30000 }),
  restore: (data: unknown) => request<{ archived: string; sales: number; pinChanged: boolean }>('POST', '/api/restore', data, { admin: true, timeoutMs: 60000 }),
  reset: () => request<{ ok: boolean; archived: string }>('POST', '/api/reset', { confirm: 'REINICIAR' }, { admin: true }),
}

// crypto.randomUUID no existe en http (las cajas entran por IP), getRandomValues sí.
export function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

// localStorage puede fallar (modo incógnito, almacenamiento lleno): nunca debe botar la app.
export const local = {
  get<T>(key: string): T | null {
    try {
      const v = localStorage.getItem(key)
      return v ? (JSON.parse(v) as T) : null
    } catch {
      return null
    }
  },
  set(key: string, value: unknown) {
    try {
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify(value))
    } catch {}
  },
}
