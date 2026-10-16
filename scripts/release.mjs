// Arma lo que se entrega para el computador Windows del evento:
//   release/POS-Buddy-Pocket-vX-Instalador.exe  (recomendado: trae Node incluido, datos en ProgramData)
//   release/POS-Buddy-Pocket-vX-Windows.zip     (versión portable, por si el instalador falla; necesita Node instalado)
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync, execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { VERSION } from '../server/version.mjs'

// Node que va dentro del instalador (Windows 64 bits). Misma versión con la que se prueba en desarrollo.
const NODE_VERSION = 'v24.20.0'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, 'release')
const APP = path.join(OUT_DIR, 'POS Buddy Pocket')
const STAGE = path.join(OUT_DIR, 'instalador')
const crlf = (s) => s.replace(/\r?\n/g, '\r\n')
const isText = (f) => /\.(bat|cmd|txt)$/i.test(f)

function copyWindowsFile(src, dest) {
  if (isText(src)) fs.writeFileSync(dest, crlf(fs.readFileSync(src, 'utf8')))
  else fs.copyFileSync(src, dest)
}

function copyApp(dest) {
  fs.mkdirSync(dest, { recursive: true })
  fs.cpSync(path.join(ROOT, 'dist'), path.join(dest, 'dist'), { recursive: true })
  fs.cpSync(path.join(ROOT, 'server'), path.join(dest, 'server'), { recursive: true })
  copyWindowsFile(path.join(ROOT, 'windows', 'LEEME.txt'), path.join(dest, 'LEEME.txt'))
  copyWindowsFile(path.join(ROOT, 'windows', 'icon.ico'), path.join(dest, 'icon.ico'))
  fs.writeFileSync(path.join(dest, 'VERSION.txt'), crlf(`POS Buddy Pocket v${VERSION}\nDesarrollado por diegoulloa.cl\nGenerado: ${new Date().toLocaleString('es-CL')}\n`))
}

// Descarga node.exe oficial (una vez; queda en .cache) y verifica su firma SHA-256 publicada por nodejs.org.
async function nodeExe() {
  const dir = path.join(ROOT, '.cache', `node-${NODE_VERSION}-win-x64`)
  const exe = path.join(dir, 'node.exe')
  if (fs.existsSync(exe)) return exe
  fs.mkdirSync(dir, { recursive: true })
  const base = `https://nodejs.org/dist/${NODE_VERSION}`
  const zipName = `node-${NODE_VERSION}-win-x64.zip`
  console.log(`Descargando ${base}/${zipName} …`)
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text()
  const expected = sums.split('\n').find((l) => l.endsWith(`  ${zipName}`))?.split(' ')[0]
  if (!expected) throw new Error(`No aparece ${zipName} en SHASUMS256.txt`)
  const res = await fetch(`${base}/${zipName}`)
  if (!res.ok) throw new Error(`Descarga falló: ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const got = crypto.createHash('sha256').update(buf).digest('hex')
  if (got !== expected) throw new Error(`SHA-256 no coincide para ${zipName}`)
  const zip = path.join(dir, zipName)
  fs.writeFileSync(zip, buf)
  execFileSync('unzip', ['-j', '-o', zip, `node-${NODE_VERSION}-win-x64/node.exe`, '-d', dir])
  fs.rmSync(zip)
  return exe
}

fs.rmSync(OUT_DIR, { recursive: true, force: true })

// 1) Versión portable (zip)
copyApp(APP)
for (const f of fs.readdirSync(path.join(ROOT, 'windows'))) if (f.endsWith('.bat')) copyWindowsFile(path.join(ROOT, 'windows', f), path.join(APP, f))
const zip = path.join(OUT_DIR, `POS-Buddy-Pocket-v${VERSION}-Windows.zip`)
execSync(`zip -rq "${zip}" "POS Buddy Pocket"`, { cwd: OUT_DIR })

// 2) Instalador
// makensis compilado localmente en .cache/nsis-3.13 (NSIS oficial para Windows + makensis para Mac).
// Se arma con: scons makensis SKIPMISC=all SKIPPLUGINS=all SKIPSTUBS=all SKIPUTILS=all NSIS_CONFIG_CONST_DATA_PATH=no
const NSISDIR = path.join(ROOT, '.cache', 'nsis-3.13')
const makensis = (script, defines) =>
  execFileSync(path.join(NSISDIR, 'makensis'), ['-V2', '-INPUTCHARSET', 'UTF8', `-DVERSION=${VERSION}`, ...Object.entries(defines).map(([k, v]) => `-D${k}=${v}`), path.join(ROOT, 'installer', script)], {
    stdio: 'inherit',
    env: { ...process.env, NSISDIR, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' },
  })

copyApp(STAGE)
// "POS Buddy Pocket.exe": abre el servidor oculto (sin ventana negra) y el navegador.
makensis('launcher.nsi', { ICON: path.join(ROOT, 'windows', 'icon.ico'), OUTFILE: path.join(STAGE, 'POS Buddy Pocket.exe') })
fs.mkdirSync(path.join(STAGE, 'node'))
fs.copyFileSync(await nodeExe(), path.join(STAGE, 'node', 'node.exe'))
const exe = path.join(OUT_DIR, `POS-Buddy-Pocket-v${VERSION}-Instalador.exe`)
makensis('installer.nsi', { SRC: STAGE, OUTFILE: exe })
fs.rmSync(STAGE, { recursive: true })

console.log(`Listo:\n  ${exe}\n  ${zip}`)
