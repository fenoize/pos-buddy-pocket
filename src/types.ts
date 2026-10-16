// variante = versión del producto (ej: Bebida → Coca-Cola / Sprite): se elige exactamente una.
export type ModifierType = 'quitar' | 'agregar' | 'variante'
export type Modifier = { id: string; name: string; type: ModifierType; price: number }
export type Product = { id: string; name: string; categoryId: string; price: number; active: boolean; sort: number; modifiers: Modifier[]; image?: string; soldOut?: boolean; description?: string }
export type Category = { id: string; name: string; sort: number }
export type Menu = { eventName: string; updatedAt?: string; categories: Category[]; products: Product[] }

export type CashSession = {
  id: string
  cashRegister: string
  cashier: string
  openedAt: string
  openingCash: number
  closedAt?: string
  countedCash?: number
  closeNotes?: string
  cashIn?: number
  cashOut?: number
  expectedCash?: number
  difference?: number
}

export type CashMove = { id: string; sessionId: string; type: 'retiro' | 'ingreso'; amount: number; reason?: string; createdAt: string }

export type SaleModifier = { name: string; type: ModifierType; price: number }
export type SaleItem = { productId: string; name: string; unitPrice: number; qty: number; modifiers: SaleModifier[]; note?: string; lineTotal: number }
export type PaymentMethod = string
// kind: cash = efectivo (vuelto + cuadre de caja), income = ingreso, nonIncome = canje/premio. detail: lo que se pide al cobrar.
export type PaymentKind = 'cash' | 'income' | 'nonIncome'
export type PaymentDetail = 'none' | 'number' | 'text'
export type PaymentMethodConfig = { id: string; label: string; kind: PaymentKind; detail: PaymentDetail; detailRequired: boolean; detailLabel: string; info: string; active: boolean }
export type Sale = {
  id: string
  number?: number
  sessionId: string
  cashRegister?: string
  cashier?: string
  createdAt: string
  items: SaleItem[]
  total: number
  customerName?: string
  paymentMethod: PaymentMethod
  paymentLabel?: string
  paymentKind?: PaymentKind
  referenceLabel?: string
  cashReceived?: number
  change?: number
  reference?: string
  status: 'pagada' | 'anulada'
  voidReason?: string
  voidedAt?: string
  // Venta hecha sin conexión: se guarda en el equipo (localCode) y se sube después; la caja principal la imprime o la da por entregada.
  offline?: boolean
  localCode?: string
  syncError?: string
  printedAt?: string
  handledAt?: string
}

export type PrintResult = { ok: boolean; skipped?: boolean; duplicate?: boolean; error?: string }

export type PrinterSettings = {
  mode: 'none' | 'network' | 'windows'
  host: string
  port: number
  shareName: string
  width: number
  removeAccents: boolean
  cut: boolean
}
export type Settings = {
  adminPin: string
  ticketFooter: string
  ticketDisclaimer: string
  storeInfo: string
  qrText: string
  qrUrl: string
  defaultPaymentMethod: PaymentMethod
  paymentMethods: PaymentMethodConfig[]
  printer: PrinterSettings
  extraBackupDir?: string
}
export type BackupStatus = { dataDir: string; backupsDir: string; extraDir: string; extraFolder: string; extra: { at: string; file: string; error: string } }
export type Config = { printerMode: PrinterSettings['mode']; defaultPaymentMethod: PaymentMethod; paymentMethods: PaymentMethodConfig[] }
export type Health = { ok: boolean; time: string; menuVersion: string; eventStartedAt: string; sessionClosed?: boolean; config?: Config; version?: string; offlinePending?: number }
export type Info = { version: string; port: number; urls: string[]; printerMode: string }
