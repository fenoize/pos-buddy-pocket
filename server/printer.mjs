// Tickets ESC/POS para impresoras térmicas (80mm = 48 columnas, 58mm = 32).
// Se puede imprimir por red (IP:9100) o por impresora compartida de Windows (USB).
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { itemTitle, methodRows, referenceLabel, saleKind, saleLabel } from './payments.mjs'

const SIZE = { n: 0x00, h: 0x01, big: 0x11, xl: 0x33 }
const WIDTH_MULT = { n: 1, h: 1, big: 2, xl: 4 }

// Code page PC850 (ESC t 2): cubre los caracteres del español.
const CP850 = { á: 0xa0, é: 0x82, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ü: 0x81, Ü: 0x9a, Á: 0xb5, É: 0x90, Í: 0xd6, Ó: 0xe0, Ú: 0xe9, '¿': 0xa8, '¡': 0xad, '°': 0xf8 }

export const money = (n) => {
  const v = Math.round(n || 0)
  return (v < 0 ? '-$' : '$') + Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

const pad2 = (n) => String(n).padStart(2, '0')
function dateTime(iso) {
  const d = new Date(iso)
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function stripAccents(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '')
}

function encode(text, removeAccents) {
  const bytes = []
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    if (code < 32) bytes.push(0x20) // sin caracteres de control: un texto escrito por el cajero no puede mandar comandos a la impresora
    else if (code < 128) bytes.push(code)
    else if (!removeAccents && CP850[ch] !== undefined) bytes.push(CP850[ch])
    else {
      const plain = stripAccents(ch)
      bytes.push(plain.length === 1 && plain.charCodeAt(0) < 128 ? plain.charCodeAt(0) : 0x3f)
    }
  }
  return Buffer.from(bytes)
}

function wrap(text, cols) {
  const words = String(text).split(/\s+/).filter(Boolean)
  const lines = []
  let cur = ''
  for (const w of words) {
    if (!cur) cur = w
    else if ((cur + ' ' + w).length <= cols) cur += ' ' + w
    else {
      lines.push(cur)
      cur = w
    }
    while (cur.length > cols) {
      lines.push(cur.slice(0, cols))
      cur = cur.slice(cols)
    }
  }
  if (cur) lines.push(cur)
  return lines.length ? lines : ['']
}

function twoCols(left, right, cols) {
  const room = cols - right.length - 1
  const parts = wrap(left, Math.max(8, room))
  const last = parts.pop()
  return [...parts, last + ' '.repeat(Math.max(1, cols - last.length - right.length)) + right]
}

// ---- Constructor de líneas ----
function builder(width) {
  const lines = []
  const add = (text, opts = {}) => {
    const size = opts.size || 'n'
    const indent = ' '.repeat(opts.indent || 0)
    for (const t of wrap(text, Math.floor(width / WIDTH_MULT[size]) - indent.length)) lines.push({ text: indent + t, align: opts.align || 'left', bold: !!opts.bold, size })
  }
  return {
    lines,
    add,
    raw: (text, opts = {}) => lines.push({ text, align: opts.align || 'left', bold: !!opts.bold, size: opts.size || 'n' }),
    cols: (l, r, opts = {}) => twoCols(l, r, width).forEach((t) => lines.push({ text: t, align: 'left', bold: !!opts.bold, size: opts.size || 'n' })),
    sep: () => lines.push({ text: '-'.repeat(width), align: 'left', bold: false, size: 'n' }),
    blank: () => lines.push({ text: '', align: 'left', bold: false, size: 'n' }),
    qr: (data) => lines.push({ qr: data, align: 'center' }),
  }
}

// Publicidad al pie: info del local + QR (ej. Instagram). Se configura en Admin → Impresora y ajustes.
function promo(b, settings) {
  const info = String(settings.storeInfo || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  if (!info.length && !settings.qrUrl) return
  b.blank()
  info.forEach((line, i) => b.add(line, { align: 'center', bold: i === 0 }))
  if (settings.qrUrl) {
    b.blank()
    if (settings.qrText) b.add(settings.qrText, { align: 'center', bold: true })
    b.qr(settings.qrUrl)
  }
}

export function saleTicket(sale, db, { reprint = false } = {}) {
  const { settings, menu } = db
  const b = builder(settings.printer.width)
  b.add(menu.eventName || 'POS Buddy Pocket', { align: 'center', bold: true, size: 'big' })
  if (reprint) b.add('*** REIMPRESION ***', { align: 'center', bold: true })
  if (sale.status === 'anulada') b.add('*** ANULADA ***', { align: 'center', bold: true, size: 'big' })
  b.blank()
  b.add('PEDIDO', { align: 'center', bold: true })
  b.add(`#${sale.number}`, { align: 'center', bold: true, size: 'xl' })
  if (sale.customerName) b.add(sale.customerName, { align: 'center', bold: true, size: 'big' })
  b.blank()
  b.add(dateTime(sale.createdAt), { align: 'center' })
  b.add(`${sale.cashRegister} - ${sale.cashier}`, { align: 'center' })
  b.sep()
  for (const it of sale.items) {
    b.cols(`${it.qty} x ${itemTitle(it)}`, money(it.lineTotal), { bold: true, size: 'h' })
    for (const m of it.modifiers.filter((x) => x.type !== 'variante')) b.add(`${m.type === 'quitar' ? '- ' : '+ '}${m.name}`, { size: 'h', indent: 4 })
    if (it.note) b.add(`Nota: ${it.note}`, { size: 'h', indent: 4 })
  }
  b.sep()
  b.cols('TOTAL', money(sale.total), { bold: true, size: 'h' })
  b.cols('Pago', saleLabel(sale))
  if (saleKind(sale) === 'cash') {
    b.cols('Recibido', money(sale.cashReceived))
    b.cols('Vuelto', money(sale.change))
  }
  if (sale.reference) b.cols(referenceLabel(sale), sale.reference)
  b.sep()
  if (settings.ticketFooter) b.add(settings.ticketFooter, { align: 'center', bold: true })
  promo(b, settings)
  if (settings.ticketDisclaimer) {
    b.blank()
    b.add(settings.ticketDisclaimer, { align: 'center' })
  }
  return b.lines
}

export function closeTicket(session, summary, products, db) {
  const b = builder(db.settings.printer.width)
  b.add('CIERRE DE CAJA', { align: 'center', bold: true, size: 'big' })
  b.add(db.menu.eventName || '', { align: 'center' })
  b.sep()
  b.cols('Caja', session.cashRegister)
  b.cols('Cajero', session.cashier)
  b.cols('Apertura', dateTime(session.openedAt))
  b.cols('Cierre', dateTime(session.closedAt))
  b.sep()
  b.cols('Ventas', String(summary.count))
  for (const [label, amount] of methodRows(summary, db.settings.paymentMethods)) b.cols(label, money(amount))
  b.cols('TOTAL VENDIDO', money(summary.income), { bold: true })
  b.cols(`Canjes (${summary.canjeCount})`, money(summary.canje))
  b.cols(`Anuladas (${summary.voidCount})`, money(summary.voided))
  b.sep()
  b.add('PRODUCTOS VENDIDOS', { bold: true })
  for (const p of products) {
    b.cols(`${p.qty} x ${p.name}`, money(p.amount))
    if (p.canjeQty) b.add(`+ ${p.canjeQty} en canje`, { indent: 4 })
  }
  if (!products.length) b.add('Sin ventas')
  b.cols('Unidades', String(products.reduce((a, p) => a + p.qty, 0)), { bold: true })
  b.sep()
  b.cols('Fondo inicial', money(session.openingCash))
  b.cols('+ Ventas en efectivo', money(summary.cash))
  if (session.cashIn) b.cols('+ Ingresos de efectivo', money(session.cashIn))
  if (session.cashOut) b.cols('- Retiros de efectivo', money(session.cashOut))
  b.cols('Efectivo esperado', money(session.expectedCash), { bold: true })
  b.cols('Efectivo contado', money(session.countedCash), { bold: true })
  b.cols('Diferencia', (session.difference > 0 ? '+' : '') + money(session.difference), { bold: true })
  if (session.closeNotes) b.add(`Notas: ${session.closeNotes}`)
  return b.lines
}

// Resumen de todo el evento (todas las cajas). Se imprime desde Admin → Reporte.
export function eventSummaryTicket({ summary, products, sessions }, db) {
  const b = builder(db.settings.printer.width)
  b.add('RESUMEN DEL EVENTO', { align: 'center', bold: true, size: 'big' })
  b.add(db.menu.eventName || '', { align: 'center' })
  b.add(`Impreso ${dateTime(new Date().toISOString())}`, { align: 'center' })
  b.sep()
  b.cols('TOTAL VENDIDO', money(summary.income), { bold: true, size: 'h' })
  b.cols('N° de ventas', String(summary.count))
  b.cols('Ticket promedio', money(summary.count ? summary.income / summary.count : 0))
  for (const [label, amount] of methodRows(summary, db.settings.paymentMethods)) b.cols(label, money(amount))
  b.cols(`Canjes (${summary.canjeCount})`, money(summary.canje))
  b.cols(`Anuladas (${summary.voidCount})`, money(summary.voided))
  b.sep()
  b.add('POR CAJA', { bold: true })
  for (const { session: c, summary: x } of sessions) {
    b.cols(`${c.cashRegister} (${c.cashier})`, money(x.income))
    b.add(c.closedAt ? `Cerrada · dif. ${(c.difference > 0 ? '+' : '') + money(c.difference || 0)}` : 'ABIERTA', { indent: 4 })
  }
  if (!sessions.length) b.add('Sin cajas')
  b.sep()
  b.add('PRODUCTOS (más vendido primero)', { bold: true })
  products.forEach((p, i) => {
    b.cols(`${i + 1}. ${p.qty} x ${p.name}`, money(p.amount))
    if (p.canjeQty) b.add(`+ ${p.canjeQty} en canje`, { indent: 4 })
  })
  if (!products.length) b.add('Sin ventas')
  b.cols('Unidades', String(products.reduce((a, p) => a + p.qty, 0)), { bold: true })
  return b.lines
}

export function testTicket(db) {
  const b = builder(db.settings.printer.width)
  b.add('PRUEBA DE IMPRESION', { align: 'center', bold: true, size: 'big' })
  b.add('POS Buddy Pocket', { align: 'center' })
  b.sep()
  b.add('Tildes: á é í ó ú ñ Ñ ¿? ¡!')
  b.add(`Ancho: ${db.settings.printer.width} columnas`)
  b.raw('1234567890'.repeat(5).slice(0, db.settings.printer.width))
  b.cols('Izquierda', 'Derecha')
  b.add('#123', { align: 'center', bold: true, size: 'xl' })
  b.sep()
  if (db.settings.storeInfo || db.settings.qrUrl) promo(b, db.settings)
  else {
    b.add('QR de prueba (si no aparece, la impresora no soporta QR):', { align: 'center' })
    b.qr('https://www.instagram.com')
  }
  return b.lines
}

export function toText(lines, width) {
  const center = (t) => ' '.repeat(Math.max(0, Math.floor((width - t.length) / 2))) + t
  return lines
    .flatMap((l) => {
      if (l.qr) return ['┌──────────┐', '│ ▓▓ QR ▓▓ │', '└──────────┘', ...wrap(l.qr, width - 4)].map(center)
      const t = l.text
      if (l.align === 'center') return [center(t)]
      if (l.align === 'right') return [t.padStart(width)]
      return [t]
    })
    .join('\n')
}

// QR nativo ESC/POS (GS ( k): modelo 2, corrección M.
function qrBytes(data, moduleSize) {
  const payload = Buffer.from(data, 'utf8')
  const len = payload.length + 3
  return Buffer.concat([
    Buffer.from([0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),
    Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, moduleSize]),
    Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]),
    Buffer.from([0x1d, 0x28, 0x6b, len & 0xff, len >> 8, 0x31, 0x50, 0x30]),
    payload,
    Buffer.from([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
  ])
}

export function toEscPos(lines, printer) {
  const out = [Buffer.from([0x1b, 0x40]), Buffer.from([0x1b, 0x74, 0x02])]
  for (const l of lines) {
    if (l.qr) {
      out.push(Buffer.from([0x1b, 0x61, 1]), qrBytes(l.qr, printer.width >= 42 ? 6 : 5), Buffer.from([0x0a]))
      continue
    }
    out.push(Buffer.from([0x1b, 0x61, l.align === 'center' ? 1 : l.align === 'right' ? 2 : 0]))
    out.push(Buffer.from([0x1b, 0x45, l.bold ? 1 : 0]))
    out.push(Buffer.from([0x1d, 0x21, SIZE[l.size] || 0]))
    out.push(encode(l.text, printer.removeAccents), Buffer.from([0x0a]))
  }
  out.push(Buffer.from([0x1b, 0x45, 0, 0x1d, 0x21, 0, 0x1b, 0x61, 0]))
  out.push(Buffer.from([0x1b, 0x64, 4]))
  if (printer.cut) out.push(Buffer.from([0x1d, 0x56, 0x42, 0x00]))
  return Buffer.concat(out)
}

function sendNetwork(buf, { host, port }) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port: Number(port) || 9100 })
    let failed = false
    sock.setTimeout(5000)
    sock.on('connect', () => sock.end(buf))
    sock.on('timeout', () => {
      failed = true
      sock.destroy()
      reject(new Error(`La impresora ${host}:${port} no responde`))
    })
    sock.on('error', (e) => {
      failed = true
      reject(new Error(`No se pudo conectar a la impresora ${host}:${port} (${e.code || e.message})`))
    })
    sock.on('close', () => !failed && resolve())
  })
}

// Impresora USB instalada en el sistema. Windows: impresora compartida (copy /b).
// Mac/Linux: cola de CUPS en modo raw (lp -o raw), el nombre es el de la cola.
function sendWindowsShare(buf, { shareName }) {
  return new Promise((resolve, reject) => {
    const tmp = path.join(os.tmpdir(), `pbp-ticket-${Date.now()}.bin`)
    fs.writeFileSync(tmp, buf)
    const [cmd, args] =
      process.platform === 'win32'
        ? ['cmd', ['/c', 'copy', '/b', tmp, `\\\\localhost\\${shareName}`]]
        : ['lp', ['-d', shareName, '-o', 'raw', tmp]]
    execFile(cmd, args, { timeout: 15000, windowsHide: true }, (err, stdout, stderr) => {
      fs.rm(tmp, () => {})
      if (err) reject(new Error(`No se pudo imprimir en la impresora USB "${shareName}" (revisa que esté encendida y que el nombre sea exacto): ${(stderr || stdout || err.message).trim()}`))
      else resolve()
    })
  })
}

// Cola: un trabajo a la vez para no mezclar tickets.
let queue = Promise.resolve()

export function print(lines, printer) {
  if (printer.mode === 'none') return Promise.resolve({ ok: true, skipped: true })
  const job = queue.then(async () => {
    const buf = toEscPos(lines, printer)
    if (printer.mode === 'network') await sendNetwork(buf, printer)
    else if (printer.mode === 'windows') await sendWindowsShare(buf, printer)
    else throw new Error(`Modo de impresora desconocido: ${printer.mode}`)
    return { ok: true }
  })
  queue = job.catch(() => {})
  return job.catch((e) => ({ ok: false, error: e.message }))
}
