// Almacenamiento en disco. Cada cambio es un "evento" que se aplica en memoria,
// se agrega a un journal (append-only) y se guarda el estado completo en db.json.
// Si db.json se corrompe, se recupera desde el último respaldo + el journal.
import fs from 'node:fs'
import path from 'node:path'
import { sampleMenu } from './sample-menu.mjs'

// Medios de pago. kind: cash = efectivo (da vuelto y cuenta en la caja), income = ingreso, nonIncome = canje/premio (no es ingreso).
// detail: qué pide al cobrar — none, number (teclado numérico) o text (descripción).
export function defaultPaymentMethods(transferInfo = '') {
  return [
    { id: 'pos', label: 'POS (tarjeta)', kind: 'income', detail: 'number', detailRequired: false, detailLabel: 'N° de operación', info: '', active: true },
    { id: 'efectivo', label: 'Efectivo', kind: 'cash', detail: 'none', detailRequired: false, detailLabel: '', info: '', active: true },
    { id: 'transferencia', label: 'Transferencia', kind: 'income', detail: 'number', detailRequired: false, detailLabel: 'N° de operación', info: transferInfo, active: true },
    { id: 'canje', label: 'Canje / Premio', kind: 'nonIncome', detail: 'text', detailRequired: true, detailLabel: 'Motivo', info: '', active: true },
  ]
}

export function defaultSettings() {
  return {
    adminPin: '1234',
    ticketFooter: 'Presenta este ticket en cocina',
    ticketDisclaimer: 'No es válido como boleta',
    storeInfo: '',
    qrText: '',
    qrUrl: '',
    defaultPaymentMethod: 'pos',
    paymentMethods: defaultPaymentMethods(),
    printer: {
      mode: 'none', // none | network | windows
      host: '192.168.1.200',
      port: 9100,
      shareName: 'POS',
      width: 48, // 48 = 80mm, 32 = 58mm
      removeAccents: false,
      cut: true,
    },
    extraBackupDir: '', // copia extra de los respaldos (pendrive, Google Drive…). Vacío = desactivada.
  }
}

function emptyDb() {
  return {
    version: 1,
    eventStartedAt: new Date().toISOString(),
    nextNumber: 1,
    menu: sampleMenu(),
    settings: defaultSettings(),
    sessions: [],
    sales: [],
    cashMoves: [], // retiros / ingresos de efectivo durante el evento
  }
}

export const EXTRA_FOLDER = 'POS Buddy Pocket respaldos'

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

export function createStore(dataDir) {
  const backupsDir = path.join(dataDir, 'backups')
  fs.mkdirSync(backupsDir, { recursive: true })
  const dbFile = path.join(dataDir, 'db.json')
  const journalFile = path.join(dataDir, 'journal.jsonl')

  let db = load()
  let dirtySinceBackup = false
  let extra = { at: '', file: '', error: '' } // resultado de la última copia extra

  function normalize(d) {
    const base = emptyDb()
    const s = { ...base.settings, ...(d.settings || {}) }
    s.printer = { ...base.settings.printer, ...(d.settings?.printer || {}) }
    // Datos de versiones anteriores: los datos de transferencia pasan al medio de pago Transferencia.
    if (!Array.isArray(d.settings?.paymentMethods)) s.paymentMethods = defaultPaymentMethods(d.settings?.transferInfo || '')
    delete s.transferInfo
    return { ...base, ...d, settings: s }
  }

  function load() {
    if (!fs.existsSync(dbFile)) {
      const fresh = emptyDb()
      if (fs.existsSync(journalFile)) replayJournal(fresh)
      return normalize(fresh)
    }
    try {
      return normalize(JSON.parse(fs.readFileSync(dbFile, 'utf8')))
    } catch (err) {
      console.error('!! db.json dañado, recuperando desde respaldo + journal:', err.message)
      fs.copyFileSync(dbFile, path.join(dataDir, `db.danado-${stamp()}.json`))
      const backups = fs.readdirSync(backupsDir).filter((f) => f.startsWith('auto-')).sort()
      let base = emptyDb()
      if (backups.length) {
        try {
          base = normalize(JSON.parse(fs.readFileSync(path.join(backupsDir, backups.at(-1)), 'utf8')))
        } catch {}
      }
      replayJournal(base)
      return normalize(base)
    }
  }

  function replayJournal(target) {
    const lines = fs.readFileSync(journalFile, 'utf8').split('\n').filter(Boolean)
    for (const line of lines) {
      try {
        applyTo(target, JSON.parse(line))
      } catch {}
    }
  }

  function applyTo(d, ev) {
    switch (ev.t) {
      case 'menu':
        d.menu = ev.menu
        break
      case 'settings':
        d.settings = ev.settings
        break
      case 'session-open':
        if (!d.sessions.some((s) => s.id === ev.session.id)) d.sessions.push(ev.session)
        break
      case 'session-close': {
        const s = d.sessions.find((x) => x.id === ev.id)
        if (s && !s.closedAt) Object.assign(s, ev.patch)
        break
      }
      case 'sale':
        if (!d.sales.some((x) => x.id === ev.sale.id)) {
          d.sales.push(ev.sale)
          d.nextNumber = Math.max(d.nextNumber, ev.sale.number + 1)
        }
        break
      case 'soldout': {
        const p = d.menu.products.find((x) => x.id === ev.id)
        if (p) {
          p.soldOut = ev.soldOut
          d.menu.updatedAt = ev.at
        }
        break
      }
      case 'cash-move':
        if (!d.cashMoves.some((x) => x.id === ev.move.id)) d.cashMoves.push(ev.move)
        break
      case 'sale-flag': {
        // Pedidos hechos sin conexión: la caja principal los imprime o los marca como entregados.
        const s = d.sales.find((x) => x.id === ev.id)
        if (s) for (const k of ['printedAt', 'handledAt']) if (ev.patch[k]) s[k] = ev.patch[k]
        break
      }
      case 'void': {
        const s = d.sales.find((x) => x.id === ev.id)
        if (s && s.status !== 'anulada') Object.assign(s, { status: 'anulada', voidReason: ev.reason, voidedAt: ev.at })
        break
      }
    }
  }

  function save() {
    const tmp = dbFile + '.tmp'
    const json = JSON.stringify(db)
    fs.writeFileSync(tmp, json)
    try {
      fs.renameSync(tmp, dbFile)
    } catch {
      // En Windows el antivirus a veces bloquea el rename: escribir directo.
      fs.writeFileSync(dbFile, json)
    }
    dirtySinceBackup = true
  }

  function commit(ev) {
    applyTo(db, ev)
    fs.appendFileSync(journalFile, JSON.stringify({ ...ev, ts: new Date().toISOString() }) + '\n')
    save()
  }

  // Copia db.json a data/backups (conserva los últimos 60 automáticos) y devuelve la ruta del archivo.
  function backupFile(prefix) {
    if (!fs.existsSync(dbFile)) save()
    const file = path.join(backupsDir, `${prefix}-${stamp()}.json`)
    fs.copyFileSync(dbFile, file)
    const autos = fs.readdirSync(backupsDir).filter((f) => f.startsWith('auto-')).sort()
    for (const f of autos.slice(0, Math.max(0, autos.length - 60))) fs.unlinkSync(path.join(backupsDir, f))
    dirtySinceBackup = false
    return file
  }

  function backupNow(prefix = 'auto') {
    const file = backupFile(prefix)
    const dir = db.settings.extraBackupDir
    if (dir)
      copyExtra(file, dir).then(
        (dest) => {
          if (extra.error) console.log('[respaldo extra] Funciona de nuevo.')
          extra = { at: new Date().toISOString(), file: dest, error: '' }
        },
        (e) => {
          if (!extra.error) console.error(`!! [respaldo extra] No se pudo copiar a ${dir}: ${e.message}`)
          extra = { ...extra, error: e.code === 'ENOENT' ? 'No se encuentra la carpeta (¿pendrive desconectado?)' : e.message }
        },
      )
    return path.basename(file)
  }

  // Copia extra fuera de este computador. Es asíncrona: un pendrive lento o desconectado nunca frena las ventas.
  async function copyExtra(file, dir) {
    const target = path.join(dir, EXTRA_FOLDER)
    await fs.promises.mkdir(target, { recursive: true })
    const name = `respaldo-${stamp()}.json`
    await fs.promises.copyFile(file, path.join(target, name + '.tmp'))
    await fs.promises.rename(path.join(target, name + '.tmp'), path.join(target, name))
    const old = (await fs.promises.readdir(target)).filter((f) => /^respaldo-.*\.json$/.test(f)).sort()
    for (const f of old.slice(0, Math.max(0, old.length - 40))) await fs.promises.unlink(path.join(target, f)).catch(() => {})
    return path.join(target, name)
  }

  // Cambia la carpeta de la copia extra. Primero la prueba: si no se puede copiar ahí, no se guarda.
  async function setExtraBackupDir(dir) {
    const dest = dir ? await copyExtra(backupFile('manual'), dir) : ''
    commit({ t: 'settings', settings: { ...db.settings, extraBackupDir: dir } })
    extra = { at: dest ? new Date().toISOString() : '', file: dest, error: '' }
  }

  // Reemplaza todos los datos por los de un respaldo. Antes guarda una copia de lo actual.
  function restore(data) {
    save()
    const name = backupNow('antes-de-restaurar')
    if (fs.existsSync(journalFile)) fs.renameSync(journalFile, path.join(backupsDir, `journal-${stamp()}.jsonl`))
    db = normalize(data)
    save()
    return name
  }

  // Respaldo automático cada 5 minutos si hubo cambios.
  setInterval(() => {
    if (dirtySinceBackup) {
      try {
        backupNow('auto')
      } catch (e) {
        console.error('Error en respaldo automático:', e.message)
      }
    }
  }, 5 * 60 * 1000).unref()

  // Archiva todo lo vendido y deja la base lista para un evento nuevo (conserva menú y ajustes).
  function resetEvent() {
    save()
    const name = backupNow('evento')
    if (fs.existsSync(journalFile)) fs.renameSync(journalFile, path.join(backupsDir, `journal-${stamp()}.jsonl`))
    db = { ...emptyDb(), menu: db.menu, settings: db.settings }
    save()
    return name
  }

  if (!fs.existsSync(dbFile)) save()

  return {
    get db() {
      return db
    },
    get extraBackup() {
      return extra
    },
    commit,
    backupNow,
    setExtraBackupDir,
    restore,
    resetEvent,
  }
}
