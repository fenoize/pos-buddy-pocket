import { useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError, local, uuid } from '../api'
import { money, normalize, parseAmount } from '../format'
import type { CashSession, Config, Menu, Modifier, PaymentMethod, PrintResult, Product, Sale, SaleModifier } from '../types'
import { itemTitle, saleKind } from '../report'
import { offlineQueue, saveOffline } from '../offline'
import { Banner, Button, Field, inputClass, Modal, NumPad } from '../ui'

type CartLine = { key: string; productId: string; name: string; unitPrice: number; qty: number; modifiers: SaleModifier[]; note: string }

const lineTotal = (l: CartLine) => l.qty * (l.unitPrice + l.modifiers.reduce((a, m) => a + m.price, 0))
const mergeKey = (productId: string, mods: SaleModifier[], note: string) => [productId, ...mods.map((m) => m.name).sort(), note.trim().toLowerCase()].join('|')
const PENDING_KEY = 'pbp.pendingSale'

export default function Sell({ menu, config, session, online, onMenuChanged }: { menu: Menu; config: Config; session: CashSession; online: boolean; onMenuChanged: () => Promise<void> }) {
  const cartKey = `pbp.cart.${session.id}`
  const [cart, setCart] = useState<CartLine[]>(() => local.get<CartLine[]>(cartKey) || [])
  const categories = useMemo(() => [...menu.categories].sort((a, b) => a.sort - b.sort).filter((c) => menu.products.some((p) => p.categoryId === c.id && p.active)), [menu])
  const [categoryId, setCategoryId] = useState(categories[0]?.id || '')
  const [customizing, setCustomizing] = useState<{ product: Product; line?: CartLine; variant?: string } | null>(null)
  const [cartOpen, setCartOpen] = useState(false)
  const [checkout, setCheckout] = useState<{ pending?: Sale } | null>(() => {
    const pending = local.get<Sale>(PENDING_KEY)
    return pending && pending.sessionId === session.id ? { pending } : null
  })

  useEffect(() => local.set(cartKey, cart), [cart, cartKey])
  useEffect(() => {
    if (!categories.some((c) => c.id === categoryId)) setCategoryId(categories[0]?.id || '')
  }, [categories, categoryId])

  const [query, setQuery] = useState('')
  // Modo "Agotados": tocar un producto lo marca/desmarca para todas las cajas.
  const [soldOutMode, setSoldOutMode] = useState(false)
  const [soldOutError, setSoldOutError] = useState('')
  const soldOutCount = menu.products.filter((p) => p.active && p.soldOut).length
  const toggleSoldOut = async (p: Product) => {
    setSoldOutError('')
    try {
      await api.setSoldOut(p.id, !p.soldOut)
      await onMenuChanged()
    } catch (e) {
      setSoldOutError((e as Error).message)
    }
  }
  const q = normalize(query)
  // Búsqueda: también encuentra versiones ("coca cola" → Bebida lata · Coca-Cola, ya elegida al abrir).
  const hits = useMemo((): { product: Product; variant?: string }[] => {
    const compact = (x: string) => normalize(x).replace(/[^a-z0-9]/g, '')
    const cq = compact(query)
    const list = menu.products.filter((p) => p.active && (cq || p.categoryId === categoryId)).sort((a, b) => a.sort - b.sort)
    if (!cq) return list.map((product) => ({ product }))
    return list.flatMap((product): { product: Product; variant?: string }[] => {
      const variants = product.modifiers.filter((m) => m.type === 'variante' && (compact(m.name).includes(cq) || compact(product.name + m.name).includes(cq)))
      if (variants.length) return variants.map((v) => ({ product, variant: v.name }))
      return compact(product.name).includes(cq) ? [{ product }] : []
    })
  }, [menu, query, categoryId])
  const showMedia = hits.some((h) => h.product.image)
  const total = cart.reduce((a, l) => a + lineTotal(l), 0)
  const count = cart.reduce((a, l) => a + l.qty, 0)

  const addLine = (line: Omit<CartLine, 'key'>, replaceKey?: string) => {
    const key = mergeKey(line.productId, line.modifiers, line.note)
    setCart((prev) => {
      const rest = replaceKey ? prev.filter((l) => l.key !== replaceKey) : prev
      const existing = rest.find((l) => l.key === key)
      if (existing) return rest.map((l) => (l.key === key ? { ...l, qty: Math.min(99, l.qty + line.qty) } : l))
      return [...rest, { ...line, key }]
    })
  }

  const changeQty = (key: string, delta: number) => setCart((prev) => prev.flatMap((l) => (l.key !== key ? [l] : l.qty + delta <= 0 ? [] : [{ ...l, qty: Math.min(99, l.qty + delta) }])))

  const editLine = (line: CartLine) => {
    const product = menu.products.find((p) => p.id === line.productId)
    if (product) setCustomizing({ product, line })
  }

  const cartView = (
    <CartPanel
      cart={cart}
      total={total}
      onQty={changeQty}
      onEdit={editLine}
      onClear={() => setCart([])}
      onCheckout={() => {
        setCartOpen(false)
        setCheckout({})
      }}
    />
  )

  return (
    <div className="flex h-full">
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="shrink-0 space-y-2 border-b border-gray-200 bg-white p-2">
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  const first = hits.find((h) => !h.product.soldOut)
                  if (e.key === 'Enter' && first && !soldOutMode) {
                    e.preventDefault() // que este Enter no agregue el producto en el modal que se abre
                    e.currentTarget.blur()
                    setCustomizing(first)
                  }
                  if (e.key === 'Escape') setQuery('')
                }}
                placeholder="🔍  Buscar producto…"
                className="w-full rounded-xl border border-gray-300 bg-gray-50 px-4 py-2.5 text-base outline-none focus:border-gray-900 focus:bg-white"
              />
              {query && (
                <button onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2 py-1 text-xl leading-none text-gray-400 hover:text-gray-700" aria-label="Limpiar búsqueda">
                  ×
                </button>
              )}
            </div>
            <button
              onClick={() => setSoldOutMode((m) => !m)}
              className={`shrink-0 whitespace-nowrap rounded-xl px-3 text-sm font-semibold ${soldOutMode ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
            >
              {soldOutMode ? 'Listo' : `Agotados${soldOutCount ? ` (${soldOutCount})` : ''}`}
            </button>
          </div>
          {soldOutMode && <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">Toca un producto para marcarlo AGOTADO o volver a dejarlo disponible. Se actualiza en todas las cajas.</div>}
          {soldOutError && <Banner kind="error">{soldOutError}</Banner>}
          {!q && (
            <div className="flex gap-2 overflow-x-auto">
              {categories.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setCategoryId(c.id)}
                  className={`whitespace-nowrap rounded-xl px-4 py-3 text-base font-semibold ${c.id === categoryId ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="grid flex-1 auto-rows-min grid-cols-2 gap-2 overflow-y-auto p-2 pb-24 sm:grid-cols-3 md:pb-2 xl:grid-cols-4">
          {hits.map(({ product: p, variant }) => (
            <button
              key={p.id + (variant || '')}
              onClick={() => (soldOutMode ? toggleSoldOut(p) : setCustomizing({ product: p, variant }))}
              disabled={!!p.soldOut && !soldOutMode}
              className={`relative flex flex-col overflow-hidden rounded-2xl bg-white text-left shadow-sm ring-1 active:scale-[0.98] active:bg-gray-100 ${soldOutMode ? 'ring-2 ring-amber-400' : 'ring-gray-200'} ${p.soldOut ? 'opacity-60' : ''}`}
            >
              {p.image ? (
                <img src={p.image} alt="" className={`aspect-[4/3] w-full object-cover ${p.soldOut ? 'grayscale' : ''}`} />
              ) : (
                showMedia && <span className="flex aspect-[4/3] w-full items-center justify-center bg-gray-100 text-5xl font-black text-gray-300">{p.name.charAt(0).toUpperCase()}</span>
              )}
              {p.soldOut && <span className="absolute left-2 top-2 rounded-lg bg-red-600 px-2 py-1 text-sm font-black tracking-wide text-white">AGOTADO</span>}
              <span className="flex min-h-20 flex-1 flex-col justify-between p-3">
                <span>
                  <span className="block text-base font-bold leading-tight sm:text-lg">{p.name}</span>
                  {variant && <span className="mt-1 inline-block rounded-md bg-sky-100 px-2 py-0.5 text-sm font-bold text-sky-900">{variant}</span>}
                  {p.description && <span className="mt-1 line-clamp-2 block text-xs leading-snug text-gray-500">{p.description}</span>}
                </span>
                <span className="mt-2 text-lg font-semibold tabular-nums text-gray-700">{money(p.price)}</span>
              </span>
            </button>
          ))}
          {!hits.length && <p className="col-span-full p-6 text-center text-gray-500">{q ? `Sin resultados para “${query}”` : 'No hay productos activos. Cárgalos en Admin → Menú.'}</p>}
        </div>
      </section>

      <aside className="hidden w-[380px] shrink-0 border-l border-gray-200 bg-white md:flex">{cartView}</aside>

      {/* Barra inferior en celular */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-gray-200 bg-white p-2 md:hidden">
        <button onClick={() => setCartOpen(true)} className="flex-1 rounded-xl bg-gray-100 px-3 py-3 text-left">
          <div className="text-xs text-gray-500">{count} {count === 1 ? 'producto' : 'productos'} · ver pedido</div>
          <div className="text-lg font-bold tabular-nums">{money(total)}</div>
        </button>
        <Button variant="success" className="px-6 text-lg" disabled={!cart.length} onClick={() => setCheckout({})}>
          Cobrar
        </Button>
      </div>

      {cartOpen && (
        <Modal title="Pedido" onClose={() => setCartOpen(false)}>
          <div className="-m-5 flex h-[75vh]">{cartView}</div>
        </Modal>
      )}

      {customizing && (
        <ProductModal
          product={customizing.product}
          line={customizing.line}
          preselect={customizing.variant}
          onClose={() => setCustomizing(null)}
          onSave={(line) => {
            addLine(line, customizing.line?.key)
            setCustomizing(null)
            setQuery('')
          }}
        />
      )}

      {checkout && (
        <Checkout
          cart={cart}
          total={total}
          session={session}
          config={config}
          online={online}
          pending={checkout.pending}
          onCancel={() => setCheckout(null)}
          onPaid={() => setCart([])}
          onFinish={() => setCheckout(null)}
        />
      )}
    </div>
  )
}

function CartPanel({ cart, total, onQty, onEdit, onClear, onCheckout }: { cart: CartLine[]; total: number; onQty: (key: string, d: number) => void; onEdit: (l: CartLine) => void; onClear: () => void; onCheckout: () => void }) {
  return (
    <div className="flex w-full flex-col">
      <div className="flex-1 overflow-y-auto">
        {!cart.length && <p className="p-8 text-center text-gray-400">Toca un producto para agregarlo</p>}
        {cart.map((l) => (
          <div key={l.key} className="flex items-start gap-2 border-b border-gray-100 px-4 py-3">
            <button className="min-w-0 flex-1 text-left" onClick={() => onEdit(l)}>
              <div className="font-semibold leading-tight">{itemTitle(l)}</div>
              {l.modifiers.filter((m) => m.type !== 'variante').map((m) => (
                <div key={m.name} className={`text-sm ${m.type === 'quitar' ? 'text-red-700' : 'text-emerald-700'}`}>
                  {m.type === 'quitar' ? '– ' : '+ '}
                  {m.name}
                  {m.price > 0 && ` (${money(m.price)})`}
                </div>
              ))}
              {l.note && <div className="text-sm italic text-gray-500">“{l.note}”</div>}
              <div className="text-sm font-semibold tabular-nums text-gray-700">{money(lineTotal(l))}</div>
            </button>
            <div className="flex shrink-0 items-center gap-1">
              <button onClick={() => onQty(l.key, -1)} className="h-10 w-10 rounded-lg bg-gray-100 text-xl font-bold hover:bg-gray-200">
                –
              </button>
              <span className="w-7 text-center text-lg font-bold tabular-nums">{l.qty}</span>
              <button onClick={() => onQty(l.key, 1)} className="h-10 w-10 rounded-lg bg-gray-100 text-xl font-bold hover:bg-gray-200">
                +
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="space-y-2 border-t border-gray-200 p-3">
        <div className="flex items-baseline justify-between px-1">
          <span className="text-gray-500">Total</span>
          <span className="text-3xl font-bold tabular-nums">{money(total)}</span>
        </div>
        <Button variant="success" className="w-full py-4 text-xl" disabled={!cart.length} onClick={onCheckout}>
          Cobrar
        </Button>
        {cart.length > 0 && (
          <button onClick={() => confirm('¿Vaciar el pedido?') && onClear()} className="w-full py-1 text-sm font-semibold text-gray-500 hover:text-red-600">
            Vaciar pedido
          </button>
        )}
      </div>
    </div>
  )
}

function ProductModal({ product, line, preselect, onClose, onSave }: { product: Product; line?: CartLine; preselect?: string; onClose: () => void; onSave: (l: Omit<CartLine, 'key'>) => void }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(line ? line.modifiers.map((m) => m.name) : preselect ? [preselect] : []))
  const [note, setNote] = useState(line?.note || '')
  const [qty, setQty] = useState(line?.qty || 1)
  const mods = product.modifiers.filter((m) => selected.has(m.name)).map((m) => ({ name: m.name, type: m.type, price: m.type === 'quitar' ? 0 : m.price }))
  const unit = product.price + mods.reduce((a, m) => a + m.price, 0)
  // Versiones (ej: Coca-Cola / Sprite): se elige exactamente una antes de agregar.
  const variants = product.modifiers.filter((m) => m.type === 'variante')
  const canSave = !variants.length || mods.some((m) => m.type === 'variante')
  const toggle = (name: string, type: Modifier['type']) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (type === 'variante') {
        variants.forEach((v) => next.delete(v.name))
        next.add(name)
      } else if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })

  const group = (type: Modifier['type'], title: string) => {
    const list = product.modifiers.filter((m) => m.type === type)
    if (!list.length) return null
    return (
      <div>
        <h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-gray-500">{title}</h3>
        <div className="grid grid-cols-2 gap-2">
          {list.map((m) => {
            const on = selected.has(m.name)
            const color = type === 'quitar' ? 'border-red-600 bg-red-50 text-red-800' : type === 'variante' ? 'border-sky-600 bg-sky-50 text-sky-900' : 'border-emerald-600 bg-emerald-50 text-emerald-800'
            return (
              <button key={m.id} onClick={() => toggle(m.name, m.type)} className={`rounded-xl border-2 px-3 py-3 text-left font-semibold ${on ? color : 'border-gray-200 bg-white'}`}>
                {on ? '✓ ' : ''}
                {m.name}
                {m.price > 0 && <span className="block text-sm font-normal">+{money(m.price)}</span>}
              </button>
            )
          })}
        </div>
      </div>
    )
  }

  const save = () => canSave && onSave({ productId: product.id, name: product.name, unitPrice: product.price, qty, modifiers: mods, note: note.trim() })
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.defaultPrevented && !e.repeat) {
        e.preventDefault()
        saveRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Escritorio: 2 columnas (foto + nota + cantidad | opciones). Celular: todo en una columna.
  const horizontal = product.modifiers.length > 0
  const md = (cls: string) => (horizontal ? cls : '')

  return (
    <Modal
      title={`${product.name} · ${money(product.price)}`}
      onClose={onClose}
      wide={horizontal}
      footer={
        <Button variant="success" className="w-full py-4 text-lg" onClick={save} disabled={!canSave}>
          {canSave ? `${line ? 'Guardar' : 'Agregar'} · ${money(unit * qty)}` : 'Elige una versión'}
        </Button>
      }
    >
      <div className={`space-y-5 ${md('md:grid md:grid-cols-2 md:gap-x-6 md:gap-y-5 md:space-y-0')}`}>
        {product.image && (
          <img
            src={product.image}
            alt=""
            className={`-mx-5 -mt-5 h-36 w-[calc(100%+2.5rem)] max-w-none object-cover sm:h-40 ${md('md:col-start-1 md:row-start-1 md:m-0 md:aspect-[4/3] md:h-auto md:w-full md:rounded-xl')}`}
          />
        )}
        <div className={`space-y-5 ${md('md:col-start-2 md:row-span-2 md:row-start-1')}`}>
          {group('variante', 'Elige una versión')}
          {group('quitar', 'Quitar')}
          {group('agregar', 'Agregar')}
        </div>
        <div className={`space-y-5 ${md(product.image ? 'md:col-start-1 md:row-start-2' : 'md:col-start-1 md:row-start-1')}`}>
          {product.description && <p className="text-sm text-gray-600">{product.description}</p>}
          <Field label="Nota para cocina (opcional)">
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej: bien cocida" maxLength={120} />
          </Field>
          <div className="flex items-center justify-between">
            <span className="font-semibold">Cantidad</span>
            <div className="flex items-center gap-2">
              <button onClick={() => setQty((q) => Math.max(1, q - 1))} className="h-11 w-11 rounded-lg bg-gray-100 text-xl font-bold">
                –
              </button>
              <span className="w-8 text-center text-xl font-bold">{qty}</span>
              <button onClick={() => setQty((q) => Math.min(99, q + 1))} className="h-11 w-11 rounded-lg bg-gray-100 text-xl font-bold">
                +
              </button>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function quickAmounts(total: number) {
  const set = new Set<number>([total])
  for (const step of [1000, 2000, 5000, 10000, 20000]) {
    const v = Math.ceil(total / step) * step
    if (v > total) set.add(v)
  }
  return [...set].sort((a, b) => a - b).slice(0, 5)
}

type Phase = 'form' | 'sending' | 'error' | 'done' | 'offline'

// Suma 1 a un correlativo respetando los ceros a la izquierda: 003 → 004, 099 → 100, 999 → 1000.
function nextNumber(ref: string) {
  const d = ref.split('')
  for (let i = d.length - 1; i >= 0; i--) {
    if (d[i] !== '9') {
      d[i] = String(Number(d[i]) + 1)
      return d.join('')
    }
    d[i] = '0'
  }
  return '1' + d.join('')
}

function Checkout({
  cart,
  total,
  session,
  config,
  online,
  pending,
  onCancel,
  onPaid,
  onFinish,
}: {
  cart: CartLine[]
  total: number
  session: CashSession
  config: Config
  online: boolean
  pending?: Sale
  onCancel: () => void
  onPaid: () => void
  onFinish: () => void
}) {
  const methods = config.paymentMethods.filter((m) => m.active)
  const [methodId, setMethodId] = useState<PaymentMethod>(pending?.paymentMethod || config.defaultPaymentMethod || methods[0]?.id || '')
  const [cash, setCash] = useState(pending?.cashReceived ? String(pending.cashReceived) : '')
  const [reference, setReference] = useState(pending?.reference || '')
  const [customerName, setCustomerName] = useState(pending?.customerName || '')
  const [phase, setPhase] = useState<Phase>(pending ? 'error' : 'form')
  const [error, setError] = useState(pending ? 'Esta venta no alcanzó a confirmarse. Reinténtala.' : '')
  const [retryable, setRetryable] = useState(true)
  const [result, setResult] = useState<{ sale: Sale; print: PrintResult } | null>(null)
  const [offlineSale, setOfflineSale] = useState<Sale | null>(null)
  const [noConnection, setNoConnection] = useState(false)
  const [sessionSales, setSessionSales] = useState<Sale[]>([])
  const sending = useRef(false)

  // Ventas de esta caja (servidor + las guardadas sin conexión) para sugerir el siguiente N° de operación.
  useEffect(() => {
    const queued = offlineQueue().filter((s) => s.sessionId === session.id)
    setSessionSales(queued)
    if (!online) return
    let alive = true
    api
      .sales(session.id)
      .then((list) => alive && setSessionSales([...list, ...queued.filter((q) => !list.some((s) => s.id === q.id))]))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [session.id])

  const method = methods.find((m) => m.id === methodId)
  const isCash = method?.kind === 'cash'
  const numberDetail = method?.detail === 'number'
  const saleTotal = pending ? pending.total : total
  const received = parseAmount(cash)
  const change = received - saleTotal
  const hasItems = !!pending || cart.length > 0
  const detailOk = !method || method.detail === 'none' || !method.detailRequired || reference.trim().length > 0
  const canConfirm = hasItems && !!method && (isCash ? received >= saleTotal : detailOk)
  // Incluye anuladas: ese número de boleta ya se usó en la máquina.
  const lastRef = numberDetail
    ? sessionSales
        .filter((s) => s.paymentMethod === methodId && /^\d+$/.test(s.reference || ''))
        .reduce<Sale | null>((a, s) => (!a || s.createdAt > a.createdAt ? s : a), null)?.reference
    : undefined
  const suggestedRef = lastRef ? nextNumber(lastRef) : ''

  const pickMethod = (id: string) => {
    setMethodId(id)
    setReference('')
  }

  const send = async (sale: Sale) => {
    if (sending.current) return
    sending.current = true
    local.set(PENDING_KEY, sale)
    setPhase('sending')
    try {
      const r = await api.createSale(sale)
      local.set(PENDING_KEY, null)
      onPaid()
      setResult(r)
      setPhase('done')
    } catch (e) {
      const err = e as ApiError
      setError(err.message)
      setRetryable(err.status === 0 || err.status >= 500)
      setNoConnection(err.status === 0)
      setPhase('error')
    } finally {
      sending.current = false
    }
  }

  // Sin conexión: la venta queda en este equipo y se sube sola después (no imprime).
  const keepOffline = (sale: Sale) => {
    const saved = saveOffline(sale)
    local.set(PENDING_KEY, null)
    onPaid()
    setOfflineSale(saved)
    setPhase('offline')
  }

  const confirmSale = () => {
    if (!canConfirm || !method) return
    ;(online ? send : keepOffline)({
      id: uuid(),
      sessionId: session.id,
      createdAt: new Date().toISOString(),
      items: cart.map((l) => ({ productId: l.productId, name: l.name, unitPrice: l.unitPrice, qty: l.qty, modifiers: l.modifiers, note: l.note || undefined, lineTotal: lineTotal(l) })),
      total,
      customerName: customerName.trim() || undefined,
      paymentMethod: method.id,
      cashReceived: isCash ? received : undefined,
      reference: method.detail !== 'none' ? reference.trim() || undefined : undefined,
      status: 'pagada',
    })
  }

  // Teclado físico: números para el efectivo o el N° de operación, Enter para confirmar.
  const confirmRef = useRef(confirmSale)
  confirmRef.current = confirmSale
  useEffect(() => {
    if (phase !== 'form') return
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
      if (e.key === 'Enter') {
        e.preventDefault()
        confirmRef.current()
      } else if (isCash && /^\d$/.test(e.key)) setCash((c) => (c.length < 9 ? (c + e.key).replace(/^0+/, '') : c))
      else if (isCash && e.key === 'Backspace') setCash((c) => c.slice(0, -1))
      else if (numberDetail && /^\d$/.test(e.key)) setReference((r) => (r.length < 20 ? r + e.key : r))
      else if (numberDetail && e.key === 'Backspace') setReference((r) => r.slice(0, -1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, isCash, numberDetail])

  const abandon = () => {
    local.set(PENDING_KEY, null)
    onCancel()
  }

  if (phase === 'done' && result) return <SaleDone result={result} config={config} onNext={onFinish} />
  if (phase === 'offline' && offlineSale) return <OfflineDone sale={offlineSale} onNext={onFinish} />

  if (phase === 'sending' || phase === 'error') {
    const sale = local.get<Sale>(PENDING_KEY)
    return (
      <Modal title={phase === 'sending' ? 'Registrando venta…' : 'La venta no se registró'}>
        <div className="space-y-4">
          {phase === 'sending' ? (
            <p className="py-6 text-center text-lg text-gray-600">Enviando al servidor e imprimiendo…</p>
          ) : (
            <>
              <Banner kind="error">{error}</Banner>
              {sale && (
                <p className="text-sm text-gray-600">
                  Venta por <b>{money(sale.total)}</b> en {methods.find((m) => m.id === sale.paymentMethod)?.label || sale.paymentMethod}. {retryable ? 'Reintentar no la duplica.' : ''}
                </p>
              )}
              {noConnection && sale && (
                <Button variant="primary" className="w-full py-4 text-lg" onClick={() => keepOffline(sale)}>
                  Guardar sin conexión y seguir vendiendo
                </Button>
              )}
              {retryable && sale && (
                <Button variant={noConnection ? 'secondary' : 'success'} className="w-full py-4 text-lg" onClick={() => send(sale)}>
                  Reintentar
                </Button>
              )}
              <Button variant="secondary" className="w-full" onClick={retryable ? abandon : () => setPhase('form')}>
                {retryable ? 'Descartar y volver al pedido' : 'Volver y corregir'}
              </Button>
              {retryable && <p className="text-xs text-gray-500">Si descartas, revisa en “Ventas” que no haya quedado registrada antes de cobrar de nuevo.</p>}
            </>
          )}
        </div>
      </Modal>
    )
  }

  const keypad = isCash || numberDetail

  return (
    <Modal
      title="Cobrar"
      onClose={onCancel}
      wide
      footer={
        <Button variant="success" className="w-full py-4 text-xl" disabled={!canConfirm} onClick={confirmSale}>
          Confirmar venta {isCash && received >= saleTotal ? `· vuelto ${money(change)}` : ''}
        </Button>
      }
    >
      <div className={`grid gap-4 ${keypad ? 'sm:grid-cols-2' : ''}`}>
        <div className="space-y-3">
          <div className="text-center">
            <div className="text-sm text-gray-500">Total a cobrar</div>
            <div className="text-5xl font-bold tabular-nums">{money(saleTotal)}</div>
          </div>
          <input
            className={inputClass}
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            placeholder="Nombre del pedido (opcional)"
            maxLength={40}
          />
          <div className="grid grid-cols-2 gap-2">
            {methods.map((m) => (
              <button key={m.id} onClick={() => pickMethod(m.id)} className={`rounded-xl border-2 py-3 font-bold ${methodId === m.id ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white'}`}>
                {m.label}
              </button>
            ))}
          </div>
          {!method && <Banner kind="warn">Elige un medio de pago.</Banner>}

          {isCash && (
            <>
              <div className="flex flex-wrap gap-2">
                {quickAmounts(saleTotal).map((v) => (
                  <button key={v} onClick={() => setCash(String(v))} className="flex-1 rounded-xl bg-amber-100 px-3 py-3 font-bold tabular-nums text-amber-900 hover:bg-amber-200">
                    {v === saleTotal ? 'Exacto' : money(v)}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-gray-100 px-4 py-2 text-center">
                  <div className="text-sm text-gray-600">Recibido</div>
                  <div className="text-2xl font-bold tabular-nums">{money(received)}</div>
                </div>
                <div className={`rounded-xl px-4 py-2 text-center ${received >= saleTotal ? 'bg-emerald-50 text-emerald-800' : 'bg-gray-50 text-gray-400'}`}>
                  <div className="text-sm">Vuelto</div>
                  <div className="text-2xl font-bold tabular-nums">{received >= saleTotal ? money(change) : '—'}</div>
                </div>
              </div>
            </>
          )}

          {numberDetail && method && (
            <div className="rounded-xl bg-gray-100 px-4 py-2">
              <div className="text-sm text-gray-600">
                {method.detailLabel} {method.detailRequired ? '(obligatorio)' : '(opcional)'}
              </div>
              <div className="min-h-9 break-all text-2xl font-bold tabular-nums">{reference || <span className="text-gray-300">—</span>}</div>
            </div>
          )}
          {numberDetail && lastRef && (
            <div className="flex items-center gap-2">
              <div className="flex-1 text-sm text-gray-600">
                Boleta anterior: <b className="tabular-nums text-gray-900">{lastRef}</b>
              </div>
              <button
                onClick={() => setReference(suggestedRef)}
                className={`rounded-xl px-4 py-3 font-bold tabular-nums ${reference === suggestedRef ? 'bg-emerald-600 text-white' : 'bg-amber-100 text-amber-900 hover:bg-amber-200'}`}
              >
                Sugerido: {suggestedRef}
              </button>
            </div>
          )}
          {method?.detail === 'text' && (
            <Field label={`${method.detailLabel} ${method.detailRequired ? '(obligatorio)' : '(opcional)'}`} hint={method.kind === 'nonIncome' ? 'No suma como ingreso, pero queda registrado.' : undefined}>
              <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} autoFocus />
            </Field>
          )}
          {method?.info && <pre className="whitespace-pre-wrap rounded-xl bg-sky-50 p-3 font-sans text-sm text-sky-900">{method.info}</pre>}
        </div>
        {isCash && <NumPad value={cash} onChange={setCash} />}
        {numberDetail && <NumPad value={reference} onChange={setReference} digits maxLength={20} />}
      </div>
    </Modal>
  )
}

function OfflineDone({ sale, onNext }: { sale: Sale; onNext: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Enter' && onNext()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onNext])

  return (
    <Modal title="Venta guardada sin conexión">
      <div className="space-y-4 text-center">
        <div>
          <div className="text-sm font-semibold uppercase tracking-wide text-gray-500">Pedido provisorio</div>
          <div className="text-6xl font-black">{sale.localCode}</div>
          {sale.customerName && <div className="text-2xl font-bold">{sale.customerName}</div>}
        </div>
        {saleKind(sale) === 'cash' && (
          <div className="rounded-xl bg-emerald-50 py-3 text-emerald-800">
            <div className="text-sm">Vuelto</div>
            <div className="text-4xl font-bold tabular-nums">{money((sale.cashReceived || 0) - sale.total)}</div>
          </div>
        )}
        <div className="rounded-xl border border-gray-200 p-3 text-left">
          {sale.items.map((it, i) => (
            <div key={i} className="font-semibold">
              {it.qty} x {itemTitle(it)}
              {it.modifiers
                .filter((m) => m.type !== 'variante')
                .map((m) => (
                  <span key={m.name} className="font-normal text-gray-600">
                    {' '}
                    · {m.type === 'quitar' ? 'sin' : '+'} {m.name}
                  </span>
                ))}
              {it.note && <span className="font-normal italic text-gray-500"> “{it.note}”</span>}
            </div>
          ))}
        </div>
        <Banner kind="warn">
          <b>No se imprimió la comanda.</b> Avisa a cocina este pedido. Se registrará solo cuando vuelva la conexión y la caja principal podrá imprimirlo.
        </Banner>
        <Button variant="primary" className="w-full py-4 text-lg" onClick={onNext} autoFocus>
          Nueva venta ↵
        </Button>
      </div>
    </Modal>
  )
}

function SaleDone({ result, config, onNext }: { result: { sale: Sale; print: PrintResult }; config: Config; onNext: () => void }) {
  const { sale } = result
  const [print, setPrint] = useState(result.print)
  const [ticket, setTicket] = useState('')
  const [reprinting, setReprinting] = useState(false)

  useEffect(() => {
    if (config.printerMode === 'none') api.ticketText(sale.id).then((r) => setTicket(r.text)).catch(() => {})
  }, [config.printerMode, sale.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Enter' && onNext()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onNext])

  const reprint = async () => {
    setReprinting(true)
    try {
      setPrint((await api.reprint(sale.id)).print)
    } catch (e) {
      setPrint({ ok: false, error: (e as Error).message })
    } finally {
      setReprinting(false)
    }
  }

  return (
    <Modal title="Venta registrada">
      <div className="space-y-4 text-center">
        <div>
          <div className="text-sm font-semibold uppercase tracking-wide text-gray-500">Pedido</div>
          <div className="text-7xl font-black tabular-nums">#{sale.number}</div>
          {sale.customerName && <div className="text-2xl font-bold">{sale.customerName}</div>}
        </div>
        {saleKind(sale) === 'cash' && (
          <div className="rounded-xl bg-emerald-50 py-3 text-emerald-800">
            <div className="text-sm">Vuelto</div>
            <div className="text-4xl font-bold tabular-nums">{money(sale.change)}</div>
          </div>
        )}
        {!print.ok && (
          <Banner kind="error">
            <b>No se imprimió el ticket.</b> {print.error}
          </Banner>
        )}
        {print.ok && !print.skipped && <Banner kind="ok">Ticket impreso</Banner>}
        {ticket && <pre className="max-h-64 overflow-auto rounded-xl bg-gray-50 p-3 text-left font-mono text-[11px] leading-tight">{ticket}</pre>}
        <div className="flex gap-2">
          {config.printerMode !== 'none' && (
            <Button variant="secondary" className="flex-1" disabled={reprinting} onClick={reprint}>
              {reprinting ? 'Imprimiendo…' : 'Reimprimir'}
            </Button>
          )}
          <Button variant="primary" className="flex-[2] py-4 text-lg" onClick={onNext} autoFocus>
            Nueva venta ↵
          </Button>
        </div>
      </div>
    </Modal>
  )
}
