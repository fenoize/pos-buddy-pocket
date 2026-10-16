import { useRef, useState } from 'react'
import { api, uuid } from '../api'
import { money, normalize, parseAmount, resizeImage } from '../format'
import type { Category, Menu, Modifier, Product } from '../types'
import { Banner, Button, Field, inputClass } from '../ui'

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v))
const small = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm outline-none focus:border-gray-900'

function move<T>(arr: T[], index: number, delta: number) {
  const j = index + delta
  if (j < 0 || j >= arr.length) return arr
  const next = [...arr]
  ;[next[index], next[j]] = [next[j], next[index]]
  return next
}

export default function MenuEditor({ menu, onSaved }: { menu: Menu; onSaved: () => Promise<void> }) {
  const [draft, setDraft] = useState<Menu>(() => {
    const m = clone(menu)
    m.categories.sort((a, b) => a.sort - b.sort)
    m.products.sort((a, b) => a.sort - b.sort)
    return m
  })
  const [dirty, setDirty] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const update = (fn: (m: Menu) => Menu) => {
    setDraft((d) => fn(clone(d)))
    setDirty(true)
    setMsg(null)
  }
  const setCategories = (fn: (c: Category[]) => Category[]) => update((m) => ({ ...m, categories: fn(m.categories) }))
  const setProducts = (fn: (p: Product[]) => Product[]) => update((m) => ({ ...m, products: fn(m.products) }))
  const patchProduct = (id: string, patch: Partial<Product>) => setProducts((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  const setMods = (id: string, fn: (m: Modifier[]) => Modifier[]) => setProducts((ps) => ps.map((p) => (p.id === id ? { ...p, modifiers: fn(p.modifiers) } : p)))

  const moveProduct = (id: string, delta: number) =>
    setProducts((ps) => {
      const p = ps.find((x) => x.id === id)!
      const siblings = ps.filter((x) => x.categoryId === p.categoryId)
      const i = siblings.indexOf(p)
      const target = siblings[i + delta]
      if (!target) return ps
      return move(ps, ps.indexOf(p), ps.indexOf(target) - ps.indexOf(p))
    })

  const save = async () => {
    setBusy(true)
    try {
      const payload: Menu = {
        ...draft,
        categories: draft.categories.map((c, i) => ({ ...c, sort: i })),
        products: draft.products.map((p, i) => ({ ...p, sort: i })),
      }
      await api.saveMenu(payload)
      await onSaved()
      setDirty(false)
      setMsg({ kind: 'ok', text: 'Menú guardado. Las demás cajas lo reciben en unos segundos.' })
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `menu_${draft.eventName.replace(/[^\w-]+/g, '_')}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const importJson = async (file: File) => {
    try {
      const m = JSON.parse(await file.text()) as Menu
      if (!Array.isArray(m.categories) || !Array.isArray(m.products)) throw new Error('El archivo no es un menú válido')
      setDraft(m)
      setDirty(true)
      setMsg({ kind: 'ok', text: 'Menú importado. Revísalo y presiona Guardar.' })
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    }
  }

  const pickImage = async (id: string, file: File) => {
    try {
      patchProduct(id, { image: await resizeImage(file) })
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message })
    }
  }

  const withMods = draft.products.filter((p) => p.modifiers.length)
  const q = normalize(query)
  const visible = (p: Product) => !q || normalize(p.name).includes(q) || normalize(p.description || '').includes(q)

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-3 pb-28 sm:p-6 sm:pb-28">
      <div className="sticky top-0 z-10 -mx-3 -mt-3 bg-gray-100 px-3 py-2 sm:-mx-6 sm:-mt-6 sm:px-6 sm:py-3">
        <input className={inputClass} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="🔍  Buscar producto en el menú…" />
      </div>
      <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm">
        <Field label="Nombre del evento (sale en el ticket)">
          <input className={inputClass} value={draft.eventName} onChange={(e) => update((m) => ({ ...m, eventName: e.target.value }))} />
        </Field>
      </section>

      <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold">Categorías</h2>
        {draft.categories.map((c, i) => {
          const used = draft.products.some((p) => p.categoryId === c.id)
          return (
            <div key={c.id} className="flex items-center gap-2">
              <input className={`${small} flex-1`} value={c.name} onChange={(e) => setCategories((cs) => cs.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)))} />
              <button className={small} onClick={() => setCategories((cs) => move(cs, i, -1))}>
                ↑
              </button>
              <button className={small} onClick={() => setCategories((cs) => move(cs, i, 1))}>
                ↓
              </button>
              <button className={`${small} text-red-600 disabled:text-gray-300`} disabled={used} title={used ? 'Tiene productos' : 'Eliminar'} onClick={() => setCategories((cs) => cs.filter((x) => x.id !== c.id))}>
                ✕
              </button>
            </div>
          )
        })}
        <Button variant="secondary" onClick={() => setCategories((cs) => [...cs, { id: uuid(), name: 'Nueva categoría', sort: cs.length }])}>
          + Categoría
        </Button>
      </section>

      {draft.categories.map((c) => {
        const items = draft.products.filter((p) => p.categoryId === c.id && visible(p))
        if (q && !items.length) return null
        return (
        <section key={c.id} className="space-y-2 rounded-2xl bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold">{c.name}</h2>
          {items.map((p) => (
              <div key={p.id} className={`rounded-xl border p-3 ${p.active ? 'border-gray-200' : 'border-dashed border-gray-300 bg-gray-50'}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1 text-sm" title="Visible en la caja">
                    <input type="checkbox" className="h-5 w-5" checked={p.active} onChange={(e) => patchProduct(p.id, { active: e.target.checked })} />
                  </label>
                  <label className="relative h-12 w-12 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-dashed border-gray-300 bg-gray-50 hover:border-gray-900" title="Subir foto">
                    {p.image ? <img src={p.image} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-xl">📷</span>}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0]
                        if (f) pickImage(p.id, f)
                        e.target.value = ''
                      }}
                    />
                  </label>
                  {p.image && (
                    <button className={`${small} text-xs text-gray-500`} title="Quitar foto" onClick={() => patchProduct(p.id, { image: undefined })}>
                      Quitar foto
                    </button>
                  )}
                  <input className={`${small} min-w-40 flex-1`} value={p.name} onChange={(e) => patchProduct(p.id, { name: e.target.value })} />
                  <input className={`${small} w-28 text-right`} inputMode="numeric" value={money(p.price)} onChange={(e) => patchProduct(p.id, { price: parseAmount(e.target.value) })} />
                  <select className={small} value={p.categoryId} onChange={(e) => patchProduct(p.id, { categoryId: e.target.value })}>
                    {draft.categories.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                  <button className={small} onClick={() => moveProduct(p.id, -1)}>
                    ↑
                  </button>
                  <button className={small} onClick={() => moveProduct(p.id, 1)}>
                    ↓
                  </button>
                  <button className={`${small} font-semibold`} onClick={() => setExpanded(expanded === p.id ? null : p.id)}>
                    Opciones ({p.modifiers.length})
                  </button>
                  <button className={`${small} text-red-600`} onClick={() => confirm(`¿Eliminar "${p.name}"?`) && setProducts((ps) => ps.filter((x) => x.id !== p.id))}>
                    ✕
                  </button>
                </div>
                <input
                  className={`${small} mt-2 w-full text-gray-600`}
                  value={p.description || ''}
                  onChange={(e) => patchProduct(p.id, { description: e.target.value || undefined })}
                  placeholder="Descripción (opcional): ej. pan brioche, 150 g de carne, cheddar"
                  maxLength={200}
                />
                {expanded === p.id && (
                  <div className="mt-3 space-y-2 rounded-lg bg-gray-50 p-3">
                    <p className="text-xs text-gray-500">Versión = el cajero debe elegir exactamente una (ej: Coca-Cola, Sprite, Fanta). Su precio se suma al del producto ($0 si cuesta lo mismo).</p>
                    {p.modifiers.map((m) => (
                      <div key={m.id} className="flex items-center gap-2">
                        <select
                          className={small}
                          value={m.type}
                          onChange={(e) => setMods(p.id, (ms) => ms.map((x) => (x.id === m.id ? { ...x, type: e.target.value as Modifier['type'], price: e.target.value === 'quitar' ? 0 : x.price } : x)))}
                        >
                          <option value="variante">Versión</option>
                          <option value="quitar">Quitar</option>
                          <option value="agregar">Agregar</option>
                        </select>
                        <input className={`${small} flex-1`} value={m.name} onChange={(e) => setMods(p.id, (ms) => ms.map((x) => (x.id === m.id ? { ...x, name: e.target.value } : x)))} />
                        <input
                          className={`${small} w-24 text-right disabled:bg-gray-100 disabled:text-gray-400`}
                          disabled={m.type === 'quitar'}
                          inputMode="numeric"
                          value={money(m.price)}
                          onChange={(e) => setMods(p.id, (ms) => ms.map((x) => (x.id === m.id ? { ...x, price: parseAmount(e.target.value) } : x)))}
                        />
                        <button className={`${small} text-red-600`} onClick={() => setMods(p.id, (ms) => ms.filter((x) => x.id !== m.id))}>
                          ✕
                        </button>
                      </div>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      <button className={small} onClick={() => setMods(p.id, (ms) => [...ms, { id: uuid(), name: 'Versión …', type: 'variante', price: 0 }])}>
                        + Versión
                      </button>
                      <button className={small} onClick={() => setMods(p.id, (ms) => [...ms, { id: uuid(), name: 'Sin …', type: 'quitar', price: 0 }])}>
                        + Quitar
                      </button>
                      <button className={small} onClick={() => setMods(p.id, (ms) => [...ms, { id: uuid(), name: 'Extra …', type: 'agregar', price: 1000 }])}>
                        + Agregar
                      </button>
                      {withMods.filter((x) => x.id !== p.id).length > 0 && (
                        <select
                          className={small}
                          value=""
                          onChange={(e) => {
                            const src = draft.products.find((x) => x.id === e.target.value)
                            if (src) setMods(p.id, () => src.modifiers.map((m) => ({ ...m, id: uuid() })))
                          }}
                        >
                          <option value="">Copiar opciones de…</option>
                          {withMods
                            .filter((x) => x.id !== p.id)
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name}
                              </option>
                            ))}
                        </select>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          <Button
            variant="secondary"
            onClick={() => {
              setQuery('')
              setProducts((ps) => [...ps, { id: uuid(), name: 'Nuevo producto', categoryId: c.id, price: 0, active: true, sort: ps.length, modifiers: [] }])
            }}
          >
            + Producto en {c.name}
          </Button>
        </section>
        )
      })}

      <section className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={exportJson}>
          Exportar menú (JSON)
        </Button>
        <Button variant="secondary" onClick={() => fileRef.current?.click()}>
          Importar menú (JSON)
        </Button>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
      </section>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white p-3">
        <div className="mx-auto flex max-w-4xl items-center gap-3">
          <div className="min-w-0 flex-1">{msg ? <Banner kind={msg.kind}>{msg.text}</Banner> : <span className="text-sm text-gray-500">{dirty ? 'Hay cambios sin guardar' : 'Sin cambios'}</span>}</div>
          <Button variant="success" disabled={!dirty || busy} onClick={save}>
            Guardar menú
          </Button>
        </div>
      </div>
    </div>
  )
}
