// POS Buddy Pocket — servidor local. Sin dependencias: solo Node.js.
// Sirve la app (dist/) a todas las cajas de la red local y guarda las ventas en data/.
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import util from 'node:util'
import { exec, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createStore, EXTRA_FOLDER } from './store.mjs'
import { summarize, byProduct } from './payments.mjs'
import { VERSION } from './version.mjs'
import { print, saleTicket, closeTicket, testTicket, eventSummaryTicket, toText, money } from './printer.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
// --data <carpeta> y --log <archivo>: los usa "POS Buddy Pocket.exe" de la versión instalada (servidor oculto, sin ventana).
const arg = (name) => {
  const i = process.argv.indexOf(name)
  return i > 0 ? process.argv[i + 1] : undefined
}
const DATA = arg('--data') || process.env.POS_DATA_DIR || path.join(ROOT, 'data')
const PORT = Number(process.env.PORT) || 3000
const READY_FILE = path.join(DATA, 'servidor.listo') // el .exe espera este archivo para saber que el servidor partió

// Sin ventana no hay dónde ver los mensajes: se guardan también en un archivo (servidor.log, se rota a los 2 MB).
const LOG = arg('--log')
if (LOG) {
  try {
    fs.mkdirSync(path.dirname(LOG), { recursive: true })
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 2_000_000) fs.renameSync(LOG, LOG + '.anterior')
    const out = fs.createWriteStream(LOG, { flags: 'a' })
    for (const k of ['log', 'error']) {
      const orig = console[k].bind(console)
      console[k] = (...a) => {
        orig(...a)
        out.write(`[${new Date().toLocaleString('es-CL')}] ${util.format(...a)}\n`)
      }
    }
  } catch {}
}
process.on('uncaughtException', (err) => {
  console.error('!! Error inesperado, el servidor se detiene:', err)
  setTimeout(() => process.exit(1), 200)
})

const store = createStore(DATA)

// ---------- utilidades ----------
class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
const bad = (msg) => new HttpError(400, msg)

function lanUrls() {
  const urls = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) urls.push(`http://${a.address}:${PORT}`)
  }
  return urls
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > 25_000_000) reject(bad('Solicitud demasiado grande'))
      else chunks.push(c)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(bad('JSON inválido'))
      }
    })
    req.on('error', reject)
  })
}

function requirePin(req) {
  if (String(req.headers['x-admin-pin'] || '') !== String(store.db.settings.adminPin)) throw new HttpError(401, 'PIN de administrador incorrecto')
}

const isInt = (n) => Number.isInteger(n)
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max)

// Retiros / ingresos de efectivo de una caja.
function cashMovesOf(sessionId) {
  const moves = store.db.cashMoves.filter((m) => m.sessionId === sessionId)
  const sumOf = (type) => moves.filter((m) => m.type === type).reduce((a, m) => a + m.amount, 0)
  return { moves, ingresos: sumOf('ingreso'), retiros: sumOf('retiro') }
}

const expectedCashOf = (session, summary, cash) => session.openingCash + summary.cash + cash.ingresos - cash.retiros

// ---------- validaciones ----------
function validateMenu(m) {
  if (!m || !Array.isArray(m.categories) || !Array.isArray(m.products)) throw bad('Menú inválido')
  const catIds = new Set(m.categories.map((c) => c.id))
  for (const c of m.categories) if (!c.id || !str(c.name)) throw bad('Hay una categoría sin nombre')
  for (const p of m.products) {
    if (!p.id || !str(p.name)) throw bad('Hay un producto sin nombre')
    if (!isInt(p.price) || p.price < 0) throw bad(`Precio inválido en "${p.name}"`)
    if (!catIds.has(p.categoryId)) throw bad(`"${p.name}" no tiene una categoría válida`)
    for (const mod of p.modifiers || []) {
      if (!str(mod.name) || !['quitar', 'agregar', 'variante'].includes(mod.type) || !isInt(mod.price) || mod.price < 0) throw bad(`Modificador inválido en "${p.name}"`)
    }
  }
  return {
    eventName: str(m.eventName, 60) || 'POS Buddy Pocket',
    updatedAt: new Date().toISOString(),
    categories: m.categories.map((c, i) => ({ id: str(c.id, 80), name: str(c.name, 40), sort: isInt(c.sort) ? c.sort : i })),
    products: m.products.map((p, i) => ({
      id: str(p.id, 80),
      name: str(p.name, 60),
      categoryId: p.categoryId,
      price: p.price,
      active: p.active !== false,
      sort: isInt(p.sort) ? p.sort : i,
      description: str(p.description, 200) || undefined,
      soldOut: !!p.soldOut || undefined,
      image: typeof p.image === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(p.image) && p.image.length <= 400_000 ? p.image : undefined,
      modifiers: (p.modifiers || []).map((mod) => ({ id: str(mod.id, 80), name: str(mod.name, 40), type: mod.type, price: mod.type === 'quitar' ? 0 : mod.price })),
    })),
  }
}

function validatePaymentMethods(list, defaultId) {
  if (!Array.isArray(list) || !list.length || list.length > 12) throw bad('Revisa los medios de pago')
  const methods = list.map((m) => {
    const label = str(m.label, 30)
    if (!label) throw bad('Hay un medio de pago sin nombre')
    const id = str(m.id, 40)
    const kind = id === 'efectivo' ? 'cash' : m.kind === 'nonIncome' ? 'nonIncome' : 'income' // solo Efectivo da vuelto
    const detail = kind === 'cash' ? 'none' : ['none', 'number', 'text'].includes(m.detail) ? m.detail : 'none'
    const detailLabel = detail === 'none' ? '' : str(m.detailLabel, 30) || (detail === 'number' ? 'N° de operación' : 'Descripción')
    return { id, label, kind, detail, detailRequired: detail !== 'none' && !!m.detailRequired, detailLabel, info: str(m.info, 400), active: m.active !== false }
  })
  if (methods.some((m) => !m.id) || new Set(methods.map((m) => m.id)).size !== methods.length) throw bad('Medios de pago con id repetido')
  if (!methods.some((m) => m.id === 'efectivo')) throw bad('El medio de pago Efectivo no se puede eliminar (puedes desactivarlo)')
  const active = methods.filter((m) => m.active)
  if (!active.length) throw bad('Debe quedar al menos un medio de pago activo')
  return { paymentMethods: methods, defaultPaymentMethod: active.some((m) => m.id === defaultId) ? defaultId : active[0].id }
}

function buildSale(body) {
  const session = store.db.sessions.find((s) => s.id === body.sessionId)
  if (!session) throw bad('La caja no existe. Vuelve a abrir caja.')
  if (session.closedAt) throw bad('Esta caja ya fue cerrada. Abre una caja nueva.')
  if (!Array.isArray(body.items) || !body.items.length) throw bad('El pedido está vacío')
  const method = store.db.settings.paymentMethods.find((m) => m.id === body.paymentMethod && m.active)
  if (!method) throw bad('Ese medio de pago no existe o fue desactivado. Elige otro.')

  const items = body.items.map((it) => {
    const qty = it.qty
    if (!isInt(qty) || qty < 1 || qty > 99) throw bad('Cantidad inválida')
    if (!isInt(it.unitPrice) || it.unitPrice < 0) throw bad('Precio inválido')
    const modifiers = (it.modifiers || []).map((m) => {
      const type = ['agregar', 'variante'].includes(m.type) ? m.type : 'quitar'
      return { name: str(m.name, 40), type, price: type !== 'quitar' && isInt(m.price) ? m.price : 0 }
    })
    if (modifiers.filter((m) => m.type === 'variante').length > 1) throw bad(`"${it.name}" tiene más de una versión elegida`)
    const lineTotal = qty * (it.unitPrice + modifiers.reduce((a, m) => a + m.price, 0))
    if (lineTotal !== it.lineTotal) throw bad(`El total de "${it.name}" no cuadra. Recarga la página.`)
    return { productId: str(it.productId, 80), name: str(it.name, 60), unitPrice: it.unitPrice, qty, modifiers, note: str(it.note, 120) || undefined, lineTotal }
  })
  const total = items.reduce((a, it) => a + it.lineTotal, 0)
  if (total !== body.total) throw bad('El total no cuadra. Recarga la página.')

  const sale = {
    id: str(body.id, 80),
    number: store.db.nextNumber,
    sessionId: session.id,
    cashRegister: session.cashRegister,
    cashier: session.cashier,
    createdAt: new Date().toISOString(),
    clientCreatedAt: str(body.createdAt, 40) || undefined,
    offline: body.offline === true || undefined,
    items,
    total,
    customerName: str(body.customerName, 40) || undefined,
    paymentMethod: method.id,
    paymentLabel: method.label,
    paymentKind: method.kind,
    reference: method.detail !== 'none' ? str(body.reference, 80) || undefined : undefined,
    referenceLabel: method.detail !== 'none' ? method.detailLabel : undefined,
    status: 'pagada',
  }
  if (!sale.id) throw bad('Falta el id de la venta')
  if (method.detailRequired && method.detail !== 'none' && !sale.reference) throw bad(`Falta: ${method.detailLabel}`)
  if (method.kind === 'cash') {
    if (!isInt(body.cashReceived) || body.cashReceived < total) throw bad('El efectivo recibido es menor al total')
    sale.cashReceived = body.cashReceived
    sale.change = body.cashReceived - total
  }
  return sale
}

// ---------- rutas API ----------
const routes = []
const route = (method, pattern, handler) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler })

route('GET', '/api/health', ({ url }) => {
  // ?session=<id>: la caja pregunta si la cerraron desde otro equipo.
  const sid = url.searchParams.get('session')
  const session = sid ? store.db.sessions.find((s) => s.id === sid) : null
  return { ok: true, time: new Date().toISOString(), menuVersion: store.db.menu.updatedAt, eventStartedAt: store.db.eventStartedAt, sessionClosed: !!session?.closedAt, config: publicConfig(), version: VERSION, offlinePending: offlinePending().length }
})

route('GET', '/api/info', () => ({ version: VERSION, port: PORT, urls: lanUrls(), printerMode: store.db.settings.printer.mode }))

// Ajustes que necesitan todas las cajas (sin PIN). Viajan también en /api/health para que se actualicen solos.
const publicConfig = () => ({ printerMode: store.db.settings.printer.mode, defaultPaymentMethod: store.db.settings.defaultPaymentMethod, paymentMethods: store.db.settings.paymentMethods })

route('GET', '/api/config', publicConfig)

route('GET', '/api/menu', () => store.db.menu)

route('PUT', '/api/menu', async ({ req }) => {
  requirePin(req)
  const menu = validateMenu(await readBody(req))
  store.commit({ t: 'menu', menu })
  return menu
})

route('POST', '/api/admin/verify', async ({ req }) => {
  const { pin } = await readBody(req)
  return { ok: String(pin) === String(store.db.settings.adminPin) }
})

route('GET', '/api/settings', ({ req }) => {
  requirePin(req)
  return store.db.settings
})

route('PUT', '/api/settings', async ({ req }) => {
  requirePin(req)
  const b = await readBody(req)
  const cur = store.db.settings
  const p = b.printer || {}
  const pin = str(b.adminPin ?? cur.adminPin, 12)
  if (!/^\d{4,12}$/.test(pin)) throw bad('El PIN debe tener entre 4 y 12 dígitos')
  const settings = {
    adminPin: pin,
    ticketFooter: str(b.ticketFooter ?? cur.ticketFooter, 120),
    ticketDisclaimer: str(b.ticketDisclaimer ?? cur.ticketDisclaimer, 200),
    storeInfo: str(b.storeInfo ?? cur.storeInfo, 400),
    qrText: str(b.qrText ?? cur.qrText, 80),
    qrUrl: str(b.qrUrl ?? cur.qrUrl, 300),
    ...validatePaymentMethods(b.paymentMethods ?? cur.paymentMethods, b.defaultPaymentMethod ?? cur.defaultPaymentMethod),
    printer: {
      mode: ['none', 'network', 'windows'].includes(p.mode) ? p.mode : cur.printer.mode,
      host: str(p.host ?? cur.printer.host, 60),
      port: Number(p.port ?? cur.printer.port) || 9100,
      shareName: str(p.shareName ?? cur.printer.shareName, 60),
      width: [32, 42, 48].includes(Number(p.width)) ? Number(p.width) : cur.printer.width,
      removeAccents: !!(p.removeAccents ?? cur.printer.removeAccents),
      cut: !!(p.cut ?? cur.printer.cut),
    },
    extraBackupDir: cur.extraBackupDir, // se cambia en Respaldo, después de probar la carpeta
  }
  store.commit({ t: 'settings', settings })
  return settings
})

route('POST', '/api/print/test', async ({ req }) => {
  requirePin(req)
  const lines = testTicket(store.db)
  return { print: await print(lines, store.db.settings.printer), text: toText(lines, store.db.settings.printer.width) }
})

route('GET', '/api/sessions', () => store.db.sessions)

route('POST', '/api/sessions', async ({ req }) => {
  const b = await readBody(req)
  const id = str(b.id, 80)
  const existing = store.db.sessions.find((s) => s.id === id)
  if (existing) return existing
  const cashRegister = str(b.cashRegister, 40)
  const cashier = str(b.cashier, 40)
  if (!id || !cashRegister || !cashier) throw bad('Completa el nombre de la caja y del cajero')
  if (!isInt(b.openingCash) || b.openingCash < 0) throw bad('Fondo inicial inválido')
  const session = { id, cashRegister, cashier, openingCash: b.openingCash, openedAt: new Date().toISOString() }
  store.commit({ t: 'session-open', session })
  console.log(`[caja] Abierta "${cashRegister}" por ${cashier} con fondo ${money(b.openingCash)}`)
  return session
})

route('POST', '/api/sessions/:id/close', async ({ req, params }) => {
  const b = await readBody(req)
  const session = store.db.sessions.find((s) => s.id === params.id)
  if (!session) throw new HttpError(404, 'Caja no encontrada')
  if (session.closedAt) return { session, print: { ok: true, skipped: true } }
  if (!isInt(b.countedCash) || b.countedCash < 0) throw bad('Efectivo contado inválido')
  const sales = store.db.sales.filter((s) => s.sessionId === session.id)
  const summary = summarize(sales)
  const cash = cashMovesOf(session.id)
  const expectedCash = expectedCashOf(session, summary, cash)
  const patch = { closedAt: new Date().toISOString(), countedCash: b.countedCash, closeNotes: str(b.closeNotes, 300) || undefined, cashIn: cash.ingresos, cashOut: cash.retiros, expectedCash, difference: b.countedCash - expectedCash }
  store.commit({ t: 'session-close', id: session.id, patch })
  try {
    store.backupNow('cierre')
  } catch (e) {
    console.error('Error en respaldo al cerrar caja:', e.message)
  }
  console.log(`[caja] Cerrada "${session.cashRegister}" — vendido ${money(summary.income)}, diferencia ${money(patch.difference)}`)
  const printResult = await print(closeTicket(session, summary, byProduct(sales), store.db), store.db.settings.printer)
  return { session, summary, print: printResult }
})

route('POST', '/api/products/:id/soldout', async ({ req, params }) => {
  const { soldOut } = await readBody(req)
  const product = store.db.menu.products.find((p) => p.id === params.id)
  if (!product) throw new HttpError(404, 'Producto no encontrado')
  store.commit({ t: 'soldout', id: product.id, soldOut: !!soldOut, at: new Date().toISOString() })
  console.log(`[menú] ${product.name}: ${soldOut ? 'AGOTADO' : 'disponible'}`)
  return product
})

route('GET', '/api/cash-moves', ({ url }) => {
  const sessionId = url.searchParams.get('sessionId')
  return sessionId ? store.db.cashMoves.filter((m) => m.sessionId === sessionId) : store.db.cashMoves
})

route('POST', '/api/cash-moves', async ({ req }) => {
  const b = await readBody(req)
  const existing = store.db.cashMoves.find((m) => m.id === b.id)
  if (existing) return { move: existing }
  const session = store.db.sessions.find((s) => s.id === b.sessionId)
  if (!session) throw bad('La caja no existe')
  if (session.closedAt) throw bad('Esta caja ya fue cerrada')
  if (!['retiro', 'ingreso'].includes(b.type)) throw bad('Tipo de movimiento inválido')
  if (!isInt(b.amount) || b.amount <= 0) throw bad('Monto inválido')
  const move = { id: str(b.id, 80), sessionId: session.id, type: b.type, amount: b.amount, reason: str(b.reason, 120) || undefined, createdAt: new Date().toISOString() }
  if (!move.id) throw bad('Falta el id del movimiento')
  if (move.type === 'retiro') {
    const cash = cashMovesOf(session.id)
    const available = expectedCashOf(session, summarize(store.db.sales.filter((s) => s.sessionId === session.id)), cash)
    if (move.amount > available) throw bad(`No puedes retirar más de lo que hay en caja (${money(available)})`)
  }
  store.commit({ t: 'cash-move', move })
  console.log(`[caja] ${move.type === 'retiro' ? 'Retiro' : 'Ingreso'} ${money(move.amount)} en "${session.cashRegister}"${move.reason ? ` (${move.reason})` : ''}`)
  return { move }
})

route('POST', '/api/print/summary', async ({ req }) => {
  requirePin(req)
  const { sales, sessions } = store.db
  const data = {
    summary: summarize(sales),
    products: byProduct(sales),
    sessions: sessions.map((session) => ({ session, summary: summarize(sales.filter((s) => s.sessionId === session.id)) })),
  }
  const lines = eventSummaryTicket(data, store.db)
  return { print: await print(lines, store.db.settings.printer), text: toText(lines, store.db.settings.printer.width) }
})

route('GET', '/api/sales', ({ url }) => {
  const sessionId = url.searchParams.get('sessionId')
  return sessionId ? store.db.sales.filter((s) => s.sessionId === sessionId) : store.db.sales
})

route('POST', '/api/sales', async ({ req }) => {
  const body = await readBody(req)
  const existing = store.db.sales.find((s) => s.id === body.id)
  if (existing) return { sale: existing, print: { ok: true, skipped: true, duplicate: true } }
  const sale = buildSale(body)
  if (sale.offline) {
    // Venta hecha sin conexión: se registra con la hora en que se vendió y NO se imprime sola;
    // la caja principal decide si imprimir la comanda o marcarla como entregada.
    const t = Date.parse(sale.clientCreatedAt)
    if (t && Math.abs(Date.now() - t) < 3 * 86400_000) sale.createdAt = new Date(t).toISOString()
    store.commit({ t: 'sale', sale })
    console.log(`[venta] #${sale.number} ${sale.cashRegister} ${money(sale.total)} (hecha SIN CONEXION, pendiente en caja principal)`)
    return { sale, print: { ok: true, skipped: true } }
  }
  store.commit({ t: 'sale', sale })
  console.log(`[venta] #${sale.number} ${sale.cashRegister} ${money(sale.total)} ${sale.paymentMethod}`)
  const printResult = await print(saleTicket(sale, store.db), store.db.settings.printer)
  if (!printResult.ok) console.error(`[impresora] #${sale.number}: ${printResult.error}`)
  return { sale, print: printResult }
})

route('POST', '/api/sales/:id/void', async ({ req, params }) => {
  requirePin(req)
  const { reason } = await readBody(req)
  const sale = store.db.sales.find((s) => s.id === params.id)
  if (!sale) throw new HttpError(404, 'Venta no encontrada')
  if (!str(reason)) throw bad('Indica el motivo de la anulación')
  store.commit({ t: 'void', id: sale.id, reason: str(reason, 200), at: new Date().toISOString() })
  console.log(`[venta] #${sale.number} ANULADA: ${reason}`)
  return sale
})

route('POST', '/api/sales/:id/print', async ({ params }) => {
  const sale = store.db.sales.find((s) => s.id === params.id)
  if (!sale) throw new HttpError(404, 'Venta no encontrada')
  const result = await print(saleTicket(sale, store.db, { reprint: !sale.offline || !!sale.printedAt }), store.db.settings.printer)
  if (result.ok && sale.offline && !sale.printedAt) store.commit({ t: 'sale-flag', id: sale.id, patch: { printedAt: new Date().toISOString() } })
  return { print: result }
})

const offlinePending = () => store.db.sales.filter((s) => s.offline && !s.printedAt && !s.handledAt && s.status !== 'anulada')

route('GET', '/api/offline-pending', () => offlinePending())

route('POST', '/api/sales/:id/handled', ({ params }) => {
  const sale = store.db.sales.find((s) => s.id === params.id)
  if (!sale) throw new HttpError(404, 'Venta no encontrada')
  store.commit({ t: 'sale-flag', id: sale.id, patch: { handledAt: new Date().toISOString() } })
  return sale
})

route('GET', '/api/sales/:id/ticket', ({ params }) => {
  const sale = store.db.sales.find((s) => s.id === params.id)
  if (!sale) throw new HttpError(404, 'Venta no encontrada')
  return { text: toText(saleTicket(sale, store.db), store.db.settings.printer.width) }
})

route('POST', '/api/backup', ({ req }) => {
  requirePin(req)
  return { file: store.backupNow('manual'), folder: path.join(DATA, 'backups') }
})

const backupStatus = () => ({ dataDir: DATA, backupsDir: path.join(DATA, 'backups'), extraDir: store.db.settings.extraBackupDir, extraFolder: EXTRA_FOLDER, extra: store.extraBackup })

route('GET', '/api/backup/status', ({ req }) => {
  requirePin(req)
  return backupStatus()
})

route('PUT', '/api/backup/extra', async ({ req }) => {
  requirePin(req)
  const dir = str((await readBody(req)).dir, 260)
  if (dir && !path.isAbsolute(dir)) throw bad('Escribe la ruta completa de la carpeta, ej: E:\\ (pendrive) o G:\\Mi unidad (Google Drive)')
  if (dir && path.resolve(dir).startsWith(path.resolve(DATA))) throw bad('Elige una carpeta fuera de la carpeta de datos del sistema')
  try {
    await store.setExtraBackupDir(dir)
  } catch (e) {
    throw bad(`No se pudo copiar en esa carpeta: ${e.code === 'ENOENT' ? 'no existe (¿pendrive desconectado o letra equivocada?)' : e.message}`)
  }
  return backupStatus()
})

// Restaura un respaldo: db.json / data/backups/*.json, la copia extra o "Descargar respaldo (JSON)" (este último no trae ajustes: se conservan los actuales).
route('POST', '/api/restore', async ({ req }) => {
  requirePin(req)
  const d = await readBody(req)
  if (!d || !Array.isArray(d.menu?.products) || !Array.isArray(d.menu?.categories) || !Array.isArray(d.sales) || !Array.isArray(d.sessions)) throw bad('El archivo no es un respaldo de POS Buddy Pocket')
  const cur = store.db
  const settings = d.settings && typeof d.settings === 'object' ? { ...d.settings, extraBackupDir: cur.settings.extraBackupDir } : cur.settings
  const data = {
    version: 1,
    eventStartedAt: d.eventStartedAt || d.sessions.map((s) => s.openedAt).sort()[0] || cur.eventStartedAt,
    nextNumber: Math.max(Number(d.nextNumber) || 1, ...d.sales.map((s) => (Number(s.number) || 0) + 1)),
    menu: d.menu,
    settings,
    sessions: d.sessions,
    sales: d.sales,
    cashMoves: Array.isArray(d.cashMoves) ? d.cashMoves : [],
  }
  const archived = store.restore(data)
  console.log(`[respaldo] Datos restaurados (${data.sales.length} ventas). Lo anterior quedó en ${archived}`)
  return { archived, sales: data.sales.length, pinChanged: String(settings.adminPin) !== String(cur.settings.adminPin) }
})

route('POST', '/api/reset', async ({ req }) => {
  requirePin(req)
  const { confirm } = await readBody(req)
  if (confirm !== 'REINICIAR') throw bad('Confirmación incorrecta')
  const archived = store.resetEvent()
  console.log(`[evento] Ventas reiniciadas. Archivo: ${archived}`)
  return { ok: true, archived }
})

// ---------- archivos estáticos ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }

function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(DIST, decodeURIComponent(pathname)))
  if (!file.startsWith(DIST)) return send(res, 403, { error: 'Prohibido' })
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html')
  if (!fs.existsSync(file)) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    return res.end('Falta la app compilada (carpeta dist). Ejecuta "npm run build".')
  }
  const ext = path.extname(file)
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  fs.createReadStream(file).pipe(res)
}

// ---------- servidor ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname)
  for (const r of routes) {
    const m = r.method === req.method && url.pathname.match(r.re)
    if (!m) continue
    try {
      return send(res, 200, await r.handler({ req, url, params: m.groups || {} }))
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err)
      return send(res, err.status || 500, { error: err.message || 'Error interno' })
    }
  }
  send(res, 404, { error: 'Ruta no encontrada' })
})

// Evita que el computador se suspenda mientras el servidor esté abierto (si se duerme, las cajas quedan sin conexión).
// Windows: SetThreadExecutionState desde un PowerShell oculto que termina solo al cerrar el servidor. Mac: caffeinate.
function keepAwake() {
  try {
    if (process.platform === 'win32') {
      const script = `
$k = Add-Type -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);' -Name Power -Namespace Pbp -PassThru
while (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue) {
  [void]$k::SetThreadExecutionState([uint32]2147483651)
  Start-Sleep -Seconds 30
}`
      const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, stdio: 'ignore' })
      child.on('error', () => console.log('  (No se pudo bloquear la suspensión: déjala en "Nunca" en Configuración → Energía)'))
      child.unref()
    } else if (process.platform === 'darwin') {
      const child = spawn('caffeinate', ['-dis', '-w', String(process.pid)], { stdio: 'ignore' })
      child.on('error', () => {})
      child.unref()
    }
  } catch {}
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`
  exec(cmd, () => {})
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`\nPOS Buddy Pocket ya está corriendo en el puerto ${PORT}. Abriendo el navegador...`)
    if (process.argv.includes('--open')) openBrowser(`http://localhost:${PORT}`)
    setTimeout(() => process.exit(0), 1500)
  } else {
    console.error(err)
    process.exit(1)
  }
})

server.listen(PORT, '0.0.0.0', () => {
  const urls = lanUrls()
  console.log('\n==============================================')
  console.log(`  POS Buddy Pocket v${VERSION} — servidor activo`)
  console.log('  Desarrollado por diegoulloa.cl')
  console.log('==============================================')
  console.log(`  En este computador:  http://localhost:${PORT}`)
  for (const u of urls) console.log(`  Otras cajas (WiFi):  ${u}`)
  if (!urls.length) console.log('  (Sin red: conecta el computador al router para sumar cajas)')
  console.log(`  Datos y respaldos:   ${DATA}`)
  console.log('\n  NO cierres esta ventana mientras se esté vendiendo.\n')
  console.log('  Este computador no se suspenderá mientras esta ventana esté abierta')
  console.log('  (igual déjalo enchufado y sin cerrar la tapa).\n')
  keepAwake()
  try {
    fs.writeFileSync(READY_FILE, String(process.pid))
  } catch {}
  if (process.argv.includes('--open')) openBrowser(`http://localhost:${PORT}`)
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log('\nCerrando servidor...')
    process.exit(0)
  })
}
