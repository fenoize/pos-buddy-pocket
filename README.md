# POS Buddy Pocket

Foodtruck POS offline para eventos. Desarrollado por [diegoulloa.cl](https://diegoulloa.cl). Un computador corre el servidor local y las cajas (el mismo computador y celulares) se conectan por el WiFi de un router sin Internet. Cada venta imprime un ticket que el cliente lleva a cocina.

## Estructura

- `server/`: servidor Node sin dependencias. Sirve `dist/`, expone `/api/*`, guarda en `data/` (`db.json` + `journal.jsonl` + `backups/`) e imprime en ESC/POS por red (IP:9100) o en una impresora compartida de Windows.
- `src/`: app React + Tailwind (abrir caja, vender, cobrar, ventas, cierre y admin: menú, reporte, Excel, impresora, QR).
- `windows/`: scripts `.bat`, ícono e instructivo (`LEEME.txt`) que van en el paquete para Windows.
- `installer/`: instalador NSIS (`installer.nsi`) y el lanzador de la versión instalada (datos en `C:\ProgramData\POS Buddy Pocket\data`).

## Desarrollo

```bash
npm install
npm run server   # API en http://localhost:3000
npm run dev      # app con recarga en http://localhost:5173 (proxy a /api)
```

## Paquete para el computador del evento

```bash
npm run release
```

Genera en `release/`:

- `POS-Buddy-Pocket-vX-Instalador.exe`: instalador para Windows con Node incluido (recomendado).
- `POS-Buddy-Pocket-vX-Windows.zip`: versión portable (necesita Node.js LTS instalado).

La primera vez descarga `node.exe` oficial (verificado con SHA-256) a `.cache/`. El instalador se arma con `makensis` compilado localmente en `.cache/nsis-3.13/` (ver comentario en `scripts/release.mjs`).

## Versiones

Sube la versión en `server/version.mjs` y `package.json`, ejecuta `npm run release` y publica el `.exe` y el `.zip` como Release de GitHub con el tag `vX.Y.Z`.
