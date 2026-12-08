import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, CheckCircle2, Loader2, Minus, Package, Plus, SlidersHorizontal, Target, Undo2, X } from 'lucide-react'
import { inventoryService, type InventoryStockItem } from '../../services/inventoryService'
import { lockScroll, unlockScroll } from '../../lib/scrollLock'

export interface AdjustStockModalProps {
  onClose: () => void
  /** One product: either its single stock line, or one line per size. */
  items: InventoryStockItem[]
  /** Opened from a size row: start with that size selected. */
  initialVariantId?: string | null
  onSuccess?: () => void
}

type AdjustType = 'RESTOCK' | 'RETURN' | 'DAMAGE' | 'CORRECTION'

const TYPES = [
  { type: 'RESTOCK', label: 'Restock', hint: '+ Add', hintClass: 'text-emerald-600', icon: Plus, iconClass: 'text-accent-dark', verb: 'Quantity to add', placeholder: 'e.g. Received new stock shipment' },
  { type: 'RETURN', label: 'Return', hint: '+ Add', hintClass: 'text-emerald-600', icon: Undo2, iconClass: 'text-blue-600', verb: 'Quantity returned', placeholder: 'e.g. Customer returned unused item' },
  { type: 'DAMAGE', label: 'Loss / Dmg', hint: '− Deduct', hintClass: 'text-red-600', icon: Minus, iconClass: 'text-red-600', verb: 'Quantity to deduct', placeholder: 'e.g. Damaged while stitching' },
  { type: 'CORRECTION', label: 'Reconcile', hint: 'Exact Set', hintClass: 'text-amber-600', icon: Target, iconClass: 'text-amber-600', verb: 'Exact stock count', placeholder: 'e.g. Monthly shelf count' },
] as const

const QUICK = [1, 5, 10, 25, 50, 100]

// The parent mounts this fresh for each product, so state starts clean.
export function AdjustStockModal({ onClose, items, initialVariantId, onSuccess }: AdjustStockModalProps) {
  const [type, setType] = useState<AdjustType>('RESTOCK')
  const [qty, setQty] = useState<number | ''>('')
  const [note, setNote] = useState('')
  const [lineId, setLineId] = useState(() => (items.find((i) => i.variant_id && i.variant_id === initialVariantId) ?? items[0]).id)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    lockScroll()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => {
      unlockScroll()
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const item = items.find((i) => i.id === lineId) ?? items[0]
  const hasSizes = !!item.variant_id
  const currentStock = item.stock
  const numQty = typeof qty === 'number' && qty > 0 ? qty : 0
  const isSet = type === 'CORRECTION'
  const newStock = type === 'RESTOCK' || type === 'RETURN'
    ? currentStock + numQty
    : type === 'DAMAGE'
      ? Math.max(0, currentStock - numQty)
      : typeof qty === 'number' ? Math.max(0, qty) : currentStock
  const netChange = newStock - currentStock
  const signed = netChange > 0 ? `+${netChange}` : String(netChange)
  const active = TYPES.find((t) => t.type === type)!

  const bump = (delta: number) => { setError(''); setQty((q) => Math.max(0, (typeof q === 'number' ? q : 0) + delta)) }

  const save = async () => {
    if (qty === '' || qty < 0) return setError('Please enter a quantity.')
    if (netChange === 0) return setError('Nothing to change — the new stock is the same as the current stock.')
    setSubmitting(true)
    setError('')
    try {
      await inventoryService.adjustStock({
        product_id: item.product_id,
        variant_id: item.variant_id || null,
        new_quantity: newStock,
        reason: type,
        note: note.trim() || undefined,
        created_by_name: 'Admin',
      })
      onSuccess?.()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : (err as { message?: string })?.message || 'Failed to adjust stock')
    } finally {
      setSubmitting(false)
    }
  }

  const stepBtn = 'w-11 h-11 shrink-0 rounded-xl bg-white border border-black/10 hover:bg-accent-dark hover:text-white flex items-center justify-center cursor-pointer transition-colors'
  const label = 'block text-[9px] font-black text-black uppercase tracking-wider mb-1.5'

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[92dvh]">
        <div className="relative flex items-center justify-between gap-3 px-5 py-4 bg-gradient-to-br from-accent/15 via-white to-accent/25 text-black border-b border-accent/30">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 shrink-0 rounded-xl bg-gradient-to-br from-accent-light via-accent to-accent-dark text-black shadow-lg shadow-accent/20 flex items-center justify-center">
              <SlidersHorizontal size={17} />
            </span>
            <div>
              <h3 className="text-lg font-black tracking-tight text-black">Adjust Inventory Stock</h3>
              <p className="text-[11px] font-semibold text-black/60">Restock, return, deduct loss, or reconcile count</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close"
            className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-accent-dark hover:text-white transition-colors cursor-pointer">
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="p-4 bg-gradient-to-r from-accent/15 via-accent/5 to-white border border-accent/40 rounded-xl flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[9px] font-black text-accent-dark uppercase tracking-wider flex items-center gap-1"><Package size={11} /> Target Item</p>
              <p className="text-sm font-black text-black mt-1 truncate">{item.name}</p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[9px] font-black text-accent-dark uppercase tracking-wider">{hasSizes ? `${item.variant_name} stock` : 'Current Stock'}</p>
              <p className="text-2xl font-black text-black mt-0.5">{currentStock} <span className="text-[10px] font-semibold text-gray-500">units</span></p>
            </div>
          </div>

          {hasSizes && (
            <div>
              <span className={label}>Variant <span className="text-accent-dark">*</span></span>
              <div className="flex flex-wrap gap-1.5">
                {items.map((i) => (
                  <button key={i.id} type="button" onClick={() => { setLineId(i.id); setError('') }}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${i.id === item.id ? 'border-accent-dark bg-accent-dark text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
                    {i.variant_name} <span className="opacity-70">· {i.stock}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <span className={label}>Select Adjustment Type <span className="text-accent-dark">*</span></span>
            <div className="grid grid-cols-4 gap-2">
              {TYPES.map((t) => {
                const on = type === t.type
                return (
                  <button key={t.type} type="button" onClick={() => { setType(t.type); setError('') }} aria-pressed={on}
                    className={`py-3 px-1 rounded-xl border flex flex-col items-center gap-1 transition-all cursor-pointer ${on ? 'border-accent-dark bg-accent-dark shadow-md' : 'border-black/10 bg-white hover:border-black/30'}`}>
                    <span className={`w-8 h-8 rounded-full flex items-center justify-center border ${on ? 'bg-white/20 border-white/40' : 'bg-white/90 border-black/10'}`}>
                      <t.icon size={14} className={on ? 'text-white' : t.iconClass} />
                    </span>
                    <span className={`text-[11px] font-bold ${on ? 'text-white' : 'text-black'}`}>{t.label}</span>
                    <span className={`text-[9px] font-bold ${on ? 'text-white' : t.hintClass}`}>{t.hint}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="p-3.5 bg-white border border-black/10 rounded-xl">
            <span className={`${label} !mb-2`}>{active.verb} <span className="text-accent-dark">*</span></span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => bump(-1)} className={stepBtn} aria-label="Decrease"><Minus size={16} /></button>
              <input
                type="number" min="0" inputMode="numeric" autoFocus aria-label={active.verb}
                className="flex-1 min-w-0 h-11 bg-white border border-black/10 focus:border-accent focus:ring-2 focus:ring-accent/15 rounded-xl text-center text-lg font-black text-black outline-none"
                placeholder={isSet ? String(currentStock) : '0'}
                value={qty}
                onWheel={(e) => e.currentTarget.blur()}
                onChange={(e) => { setError(''); setQty(e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value, 10) || 0)) }}
              />
              <button type="button" onClick={() => bump(1)} className={stepBtn} aria-label="Increase"><Plus size={16} /></button>
            </div>
            {!isSet && (
              <div className="flex items-center gap-1.5 mt-2.5 flex-wrap">
                <span className="text-[9px] font-black text-black uppercase tracking-wider mr-1">Quick:</span>
                {QUICK.map((n) => (
                  <button key={n} type="button" onClick={() => bump(n)}
                    className="px-2.5 py-1 rounded-lg bg-white border border-black/10 hover:bg-accent-dark hover:border-accent-dark hover:text-white text-[10px] font-black text-black cursor-pointer transition-colors">
                    +{n}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="px-3.5 py-2.5 bg-white border border-black/10 rounded-xl flex items-center justify-between text-xs">
            <span className="font-semibold text-gray-700">
              Current: <strong className="text-black">{currentStock}</strong>
              <span className="mx-1.5 text-gray-400">→</span>
              New Stock: <strong className="text-accent-dark">{newStock}</strong> units
            </span>
            <span className={`font-black ${netChange > 0 ? 'text-emerald-600' : netChange < 0 ? 'text-red-600' : 'text-gray-400'}`}>{signed}</span>
          </div>

          <label className="block">
            <span className={label}>Adjustment Note <span className="normal-case tracking-normal text-gray-400">(optional)</span></span>
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder={active.placeholder}
              className="w-full bg-white border border-black/10 focus:border-accent focus:ring-2 focus:ring-accent/15 rounded-xl px-3 py-2.5 text-xs font-semibold text-black outline-none placeholder:font-medium placeholder:text-gray-400" />
          </label>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-700 flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" /><span>{error}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-4 bg-white border-t border-black/10 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-5 py-2.5 rounded-xl border border-black/10 bg-white font-black text-[11px] uppercase tracking-wider text-black hover:bg-black/5 cursor-pointer">Cancel</button>
          <button type="button" onClick={() => void save()} disabled={submitting}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-accent-dark via-accent to-accent-dark text-black font-black text-[11px] uppercase tracking-wider shadow-md shadow-accent/30 hover:brightness-110 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer transition-all">
            {submitting ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
            Update ({signed})
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
