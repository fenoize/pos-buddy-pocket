import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { api, setAdminPin } from './api'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success'
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-gray-900 text-white hover:bg-gray-800 disabled:bg-gray-300',
  success: 'bg-emerald-600 text-white hover:bg-emerald-500 disabled:bg-gray-300',
  secondary: 'bg-white text-gray-900 border border-gray-300 hover:bg-gray-50 disabled:text-gray-400',
  danger: 'bg-red-600 text-white hover:bg-red-500 disabled:bg-gray-300',
  ghost: 'text-gray-700 hover:bg-gray-200',
}

export function Button({ variant = 'primary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button {...props} className={`rounded-xl px-4 py-3 font-semibold transition active:scale-[0.98] ${VARIANTS[variant]} ${className}`} />
}

export function Modal({ title, onClose, children, wide, footer }: { title: string; onClose?: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  useEffect(() => {
    if (!onClose) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        className={`flex max-h-full w-full flex-col bg-white sm:max-h-[92vh] sm:rounded-2xl sm:shadow-2xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <h2 className="text-lg font-bold">{title}</h2>
          {onClose && (
            <button onClick={onClose} className="-mr-2 rounded-lg px-3 py-1 text-2xl leading-none text-gray-500 hover:bg-gray-100" aria-label="Cerrar">
              ×
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
        {footer && <div className="shrink-0 border-t border-gray-200 p-3">{footer}</div>}
      </div>
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </label>
  )
}

export const inputClass = 'w-full rounded-xl border border-gray-300 bg-white px-4 py-3 text-base outline-none focus:border-gray-900 focus:ring-2 focus:ring-gray-900/10'

// digits: para N° de operación (se guardan los ceros a la izquierda). Sin digits: montos en pesos.
export function NumPad({ value, onChange, digits = false, maxLength = 9 }: { value: string; onChange: (v: string) => void; digits?: boolean; maxLength?: number }) {
  const press = (k: string) => {
    if (k === '⌫') onChange(value.slice(0, -1))
    else if (k === 'C') onChange('')
    else if (value.length + k.length <= maxLength) onChange(digits ? value + k : (value + k).replace(/^0+/, ''))
  }
  return (
    <div className="grid grid-cols-3 gap-2">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '000'].map((k) => (
        <button key={k} type="button" onClick={() => press(k)} className="rounded-xl bg-gray-100 py-3 text-xl font-semibold hover:bg-gray-200 active:bg-gray-300">
          {k}
        </button>
      ))}
      <button type="button" onClick={() => press('⌫')} className="col-span-3 rounded-xl bg-gray-100 py-2 text-lg font-semibold hover:bg-gray-200">
        ⌫ Borrar
      </button>
    </div>
  )
}

export function Banner({ kind, children }: { kind: 'error' | 'warn' | 'ok' | 'info'; children: ReactNode }) {
  const cls = { error: 'bg-red-50 text-red-800 border-red-200', warn: 'bg-amber-50 text-amber-900 border-amber-200', ok: 'bg-emerald-50 text-emerald-800 border-emerald-200', info: 'bg-sky-50 text-sky-900 border-sky-200' }[kind]
  return <div className={`rounded-xl border px-4 py-3 text-sm ${cls}`}>{children}</div>
}

// Pide el PIN de administrador y lo deja configurado para las llamadas protegidas.
export function PinPrompt({ title = 'PIN de administrador', onOk, onCancel }: { title?: string; onOk: () => void; onCancel: () => void }) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      const r = await api.verifyPin(pin)
      if (r.ok) {
        setAdminPin(pin)
        onOk()
      } else setError('PIN incorrecto')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={title} onClose={onCancel}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        className="space-y-4"
      >
        <input autoFocus type="password" inputMode="numeric" className={`${inputClass} text-center text-2xl tracking-[0.5em]`} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} />
        {error && <Banner kind="error">{error}</Banner>}
        <Button className="w-full" disabled={!pin || busy}>
          Continuar
        </Button>
      </form>
    </Modal>
  )
}

export function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm">
      <div className="text-sm text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-gray-500">{sub}</div>}
    </div>
  )
}
