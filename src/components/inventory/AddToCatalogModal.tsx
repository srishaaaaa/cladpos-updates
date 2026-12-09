import { useEffect, useState } from 'react'
import { Loader2, PackagePlus, Plus, Trash2, X } from 'lucide-react'
import { inventoryService, type CategoryRecord } from '../../services/inventoryService'
import { EXTRAS_MISSING_HINT, fetchVariantAlerts } from '../../services/inventoryExtras'
import { fetchVariantsByProduct } from '../../services/variantService'
import { createProduct, updateProduct } from '../../services/productCreate'
import { useProductStore } from '../../store/store'
import { useAlarmStore } from '../../store/alarmStore'

interface Props {
  /** open an existing product for editing */
  productId?: number | string | null
  onClose: () => void
  /** called after the product is saved (e.g. to reload category lists) */
  onSaved?: (product: { id: number; name: string; price: number }) => void
}

interface VariantDraft { id: string; existing?: boolean; name: string; price: string; cost: string; stock: number | ''; alert: string }

const pfLabel = 'block text-[9px] font-black text-black uppercase tracking-wider mb-1.5'
const pfInput = 'w-full bg-white border border-black/10 focus:border-accent focus:ring-2 focus:ring-accent/15 rounded-xl px-3 py-2.5 text-xs font-semibold text-black placeholder:text-black/35 focus:outline-none transition-colors'
const pfHint = 'text-[9px] text-black/45 font-semibold mt-1'

const newVariant = (): VariantDraft => ({ id: `v_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, name: '', price: '', cost: '', stock: '', alert: '' })

const Section = ({ n, title, sub }: { n: string; title: string; sub?: string }) => (
  <div className="mb-3 flex items-center gap-2.5">
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-[10px] font-black text-accent-dark">{n}</span>
    <div>
      <p className="text-[11px] font-black uppercase tracking-wider text-black leading-tight">{title}</p>
      {sub && <p className="text-[10px] font-semibold text-black/45">{sub}</p>}
    </div>
  </div>
)

const Switch = ({ on, onClick }: { on: boolean; onClick: () => void }) => (
  <button type="button" role="switch" aria-checked={on} onClick={onClick}
    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${on ? 'bg-accent-dark' : 'bg-black/15'}`}>
    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
  </button>
)

/** Mr.Black's "Add New Product" popup, opened from the billing panel's Add To Catalog button. */
export function AddToCatalogModal({ productId, onClose, onSaved }: Props) {
  const fetchProducts = useProductStore((s) => s.fetchProducts)
  const editing = productId != null && productId !== ''
  const editTarget = useProductStore((s) => (editing ? s.products.find((p) => String(p.id) === String(productId)) : undefined))
  const defaultLimit = useAlarmStore((s) => s.defaultLimit)
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [name, setName] = useState('')
  const [category, setCategory] = useState('')
  const [desc, setDesc] = useState('')
  const [price, setPrice] = useState<number | ''>('')
  const [cost, setCost] = useState<number | ''>('')
  const [stock, setStock] = useState<number | ''>('')
  const [lowStock, setLowStock] = useState<number | ''>('')
  const [hasVariants, setHasVariants] = useState(false)
  const [variants, setVariants] = useState<VariantDraft[]>([])
  const [showInBilling, setShowInBilling] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadedFor, setLoadedFor] = useState<string | number | null>(null)

  useEffect(() => {
    inventoryService.fetchCategories()
      .then((list) => setCategories(list.filter((c) => c.name_en.trim().toLowerCase() !== 'unregistered')))
      .catch(() => { /* the category box still accepts typed names */ })
  }, [])

  // load the product being edited
  useEffect(() => {
    if (!editing || !editTarget || loadedFor === editTarget.id) return
    setLoadedFor(editTarget.id)
    setName(editTarget.name || '')
    setCategory(editTarget.category && editTarget.category.trim().toLowerCase() !== 'general' ? editTarget.category : '')
    setDesc(editTarget.description || '')
    setPrice(editTarget.price ? Number(editTarget.price) : '')
    setCost(editTarget.purchasePrice != null ? Number(editTarget.purchasePrice) : '')
    setStock(Number(editTarget.stockQuantity ?? editTarget.stock ?? 0))
    setLowStock(editTarget.lowStockAlert != null && editTarget.lowStockAlert > 0 ? Number(editTarget.lowStockAlert) : '')
    setShowInBilling(editTarget.showInBilling !== false)
    setHasVariants(Boolean(editTarget.hasVariants))
    if (editTarget.hasVariants) {
      Promise.all([fetchVariantsByProduct(String(editTarget.id)), fetchVariantAlerts()]).then(([vars, alerts]) => {
        setVariants(vars.map((v) => ({
          id: v.id, existing: true, name: v.variantName, price: String(v.price ?? ''), cost: v.purchasePrice ? String(v.purchasePrice) : '',
          stock: v.stock || 0, alert: alerts.has(v.id) ? String(alerts.get(v.id)) : '',
        })))
      }).catch(() => { /* the product can still be edited without its sizes */ })
    }
  }, [editing, editTarget, loadedFor])

  const variantStockTotal = variants.reduce((s, v) => s + (Number(v.stock) || 0), 0)

  const toggleVariants = (on: boolean) => {
    setHasVariants(on)
    if (on && variants.length === 0) {
      setVariants([{ ...newVariant(), price: price === '' ? '' : String(price), cost: cost === '' ? '' : String(cost) }])
    }
  }
  const updateVariant = (id: string, patch: Partial<VariantDraft>) => setVariants((p) => p.map((v) => (v.id === id ? { ...v, ...patch } : v)))

  const num = (value: number | '', set: (v: number | '') => void, o: { float?: boolean; placeholder?: string; disabled?: boolean } = {}) => (
    <input
      type="number" min="0" disabled={o.disabled} placeholder={o.placeholder ?? (o.float ? '0.00' : '0')}
      className={`${pfInput} font-bold disabled:cursor-not-allowed disabled:bg-black/[0.03] disabled:text-black/30 disabled:placeholder:text-black/35 disabled:placeholder:font-semibold`}
      value={value} onWheel={(e) => e.currentTarget.blur()}
      onChange={(e) => set(e.target.value === '' ? '' : o.float ? parseFloat(e.target.value) : parseInt(e.target.value, 10))}
    />
  )

  const save = async () => {
    if (saving) return
    const productName = name.trim()
    if (!productName) { alert('Please enter the product name.'); return }

    const rows = hasVariants ? variants.filter((v) => v.name.trim() || v.price || v.stock !== '') : []
    if (hasVariants) {
      if (rows.length === 0) { alert('Add at least one variant, or turn variants off.'); return }
      if (rows.some((v) => !v.name.trim())) { alert('Every variant needs a name (e.g., M / Red).'); return }
      if (rows.some((v) => !(Number(v.price) > 0))) { alert('Every variant needs a selling price.'); return }
      const names = rows.map((v) => v.name.trim().toLowerCase())
      if (new Set(names).size !== names.length) { alert('Two variants have the same name.'); return }
    } else if (!(Number(price) > 0)) {
      alert('Selling price must be greater than 0.')
      return
    }

    setSaving(true)
    try {
      // a newly typed category is added to the managed list; the product still saves if that fails
      const typed = category.trim()
      let match = categories.find((c) => c.name_en.toLowerCase() === typed.toLowerCase())
      if (typed && !match) {
        try { match = await inventoryService.createCategory({ name_en: typed, sort_order: categories.length }) } catch { /* non-fatal */ }
      }

      const first = rows[0]
      const sellPrice = hasVariants ? Number(first.price) : Number(price)
      const costValue = hasVariants ? Number(first.cost) : Number(cost)
      const input = {
        name: productName,
        categoryId: match ? Number(match.id) : null,
        categoryName: match ? match.name_en : typed || 'General',
        description: desc,
        price: sellPrice,
        cost: Number.isFinite(costValue) && costValue > 0 ? costValue : null,
        stock: hasVariants ? variantStockTotal : Number(stock) || 0,
        alert: !hasVariants && Number(lowStock) > 0 ? Number(lowStock) : null,
        showInBilling,
        variants: rows.map((v) => ({
          id: v.existing ? v.id : undefined,
          name: v.name.trim(),
          price: Number(v.price),
          cost: Number(v.cost) > 0 ? Number(v.cost) : null,
          stock: Math.max(0, Number(v.stock) || 0),
          alert: Number(v.alert) > 0 ? Number(v.alert) : null,
        })),
      }
      const result = editing ? await updateProduct(Number(productId), input) : await createProduct(input)

      await fetchProducts(true)
      onSaved?.({ id: result.id, name: result.name, price: sellPrice })
      onClose()
      if (result.failedVariants.length) alert(`Product saved, but these variants could not be saved: ${result.failedVariants.join(', ')}. Add them from Inventory.`)
      else if (!result.extrasSaved) alert(`Product saved. ${EXTRAS_MISSING_HINT}`)
    } catch (err) {
      console.error('Add To Catalog failed:', err)
      alert(err instanceof Error && err.message ? err.message : 'Could not save the product. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-black/10 w-full max-w-3xl max-h-[92vh] overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
        <div className="px-6 py-4 border-b border-accent/30 bg-gradient-to-br from-accent/15 via-white to-accent/20 flex justify-between items-center shrink-0">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-accent-light via-accent to-accent-dark text-black shadow-md shadow-accent/20">
              <PackagePlus className="w-5 h-5" />
            </span>
            <div>
              <p className="text-[9px] font-black uppercase tracking-[0.3em] text-accent-dark">Inventory</p>
              <h3 className="text-lg font-black text-black tracking-tight leading-tight">{editing ? 'Edit Product' : 'Add New Product'}</h3>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close"
            className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-accent-dark hover:border-accent-dark hover:text-white transition-colors cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto bg-accent/[0.04] p-5 space-y-4">
          <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
            <Section n="1" title="Basic Details" sub="Name, category and a short note" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className={pfLabel}>Product Name <span className="text-[#DC2626]">*</span></label>
                <input type="text" placeholder="e.g., Formal Shirt / Slim Fit Trouser" className={`${pfInput} font-bold`} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
              </div>
              <div>
                <label className={pfLabel}>Category</label>
                <input type="text" list="catalog-category-list" placeholder="e.g., Shirts, Trousers" className={pfInput} value={category} onChange={(e) => setCategory(e.target.value)} />
                <datalist id="catalog-category-list">
                  {categories.map((c) => <option key={c.id} value={c.name_en} />)}
                </datalist>
                <p className={pfHint}>Pick one or type a new category.</p>
              </div>
              <div>
                <label className={pfLabel}>Description / Notes</label>
                <input type="text" placeholder="e.g., Pure Linen, Navy Blue" className={pfInput} value={desc} onChange={(e) => setDesc(e.target.value)} />
                <p className={pfHint}>Optional.</p>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
            <Section n="2" title="Pricing & Stock" sub={hasVariants ? 'With variants, price and cost are set for each size / colour below' : 'Cost price is for your records only — never used in billing'} />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className={hasVariants ? 'opacity-60' : ''}>
                <label className={pfLabel}>Selling Price (₹) {!hasVariants && <span className="text-[#DC2626]">*</span>}</label>
                {hasVariants ? num('', () => {}, { float: true, disabled: true, placeholder: 'Per variant' }) : num(price, setPrice, { float: true })}
              </div>
              <div className={hasVariants ? 'opacity-60' : ''}>
                <label className={pfLabel}>Cost Price (₹)</label>
                {hasVariants ? num('', () => {}, { float: true, disabled: true, placeholder: 'Per variant' }) : num(cost, setCost, { float: true })}
              </div>
              <div>
                <label className={pfLabel}>Current Stock</label>
                {hasVariants ? (
                  <div className="w-full rounded-xl border border-accent/40 bg-accent/15 px-3 py-2.5 text-xs font-black text-black flex items-baseline gap-1.5">
                    {variantStockTotal}
                    <span className="text-[9px] font-black uppercase tracking-wider text-accent-dark">All variants</span>
                  </div>
                ) : num(stock, setStock)}
              </div>
              <div className={hasVariants ? 'opacity-60' : ''}>
                <label className={pfLabel}>Low Stock Alert</label>
                {hasVariants ? num('', () => {}, { disabled: true, placeholder: 'Per variant' }) : num(lowStock, setLowStock, { placeholder: String(defaultLimit || 0) })}
              </div>
            </div>
            <p className={pfHint}>
              {hasVariants
                ? 'Price, cost and stock come from the variants. Low stock alert is also set per variant.'
                : `Low stock alert warns you in Inventory when stock falls to this level${defaultLimit > 0 ? ` (blank uses the default of ${defaultLimit})` : ''}.`}
            </p>
          </section>

          <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <Section n="3" title="Variants" sub="Sizes (S, M, L, XL), colours or SKUs" />
              <div className="mt-0.5"><Switch on={hasVariants} onClick={() => toggleVariants(!hasVariants)} /></div>
            </div>

            {hasVariants && (
              <div className="space-y-3">
                <div className="rounded-xl border border-black/5 bg-accent/[0.04] p-3 space-y-2">
                  <div className="hidden sm:grid grid-cols-[1.4fr_0.9fr_0.9fr_0.8fr_0.9fr_auto] gap-2 px-1">
                    {['Variant', 'Price (₹)', 'Cost (₹)', 'Stock', 'Low Stock Alert'].map((h) => (
                      <span key={h} className="text-[9px] font-black text-black uppercase tracking-wider">{h}</span>
                    ))}
                    <span className="w-8" />
                  </div>
                  {variants.map((v) => {
                    const limit = Number(v.alert) > 0 ? Number(v.alert) : defaultLimit
                    const qty = v.stock === '' ? 0 : Number(v.stock)
                    const state = qty <= 0 ? 'out' : limit > 0 && qty <= limit ? 'low' : 'ok'
                    return (
                      <div key={v.id} className="grid grid-cols-2 sm:grid-cols-[1.4fr_0.9fr_0.9fr_0.8fr_0.9fr_auto] gap-2 items-center">
                        <input type="text" placeholder="e.g., M / Red" aria-label="Variant name" className={`${pfInput} col-span-2 sm:col-span-1`} value={v.name} onChange={(e) => updateVariant(v.id, { name: e.target.value })} />
                        <input type="number" min="0" aria-label="Variant price" placeholder="Price *" className={pfInput} value={v.price} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => updateVariant(v.id, { price: e.target.value })} />
                        <input type="number" min="0" aria-label="Variant cost" placeholder="Cost" className={pfInput} value={v.cost} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => updateVariant(v.id, { cost: e.target.value })} />
                        <div className="relative">
                          <input type="number" min="0" aria-label="Variant stock" placeholder="0"
                            className={`${pfInput} font-bold pr-6 ${state === 'out' ? '!border-[#DC2626]/50 !bg-[#FEF2F2]' : state === 'low' ? '!border-[#F59E0B]/60 !bg-[#FFFBEB]' : ''}`}
                            value={v.stock} onWheel={(e) => e.currentTarget.blur()}
                            onChange={(e) => updateVariant(v.id, { stock: e.target.value === '' ? '' : parseInt(e.target.value, 10) })} />
                          <span title={state === 'out' ? 'Out of stock' : state === 'low' ? `Low stock (alert at ${limit})` : 'In stock'}
                            className={`pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-2 w-2 rounded-full ${state === 'out' ? 'bg-[#DC2626]' : state === 'low' ? 'bg-[#F59E0B]' : 'bg-[#16A34A]'}`} />
                        </div>
                        <input type="number" min="0" aria-label="Variant low stock alert" title="Alert when this variant's stock falls to this number. Blank uses the default in Inventory → Stock Alert."
                          placeholder={String(defaultLimit || 0)} className={pfInput} value={v.alert} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => updateVariant(v.id, { alert: e.target.value })} />
                        <button type="button" onClick={() => setVariants((p) => p.filter((x) => x.id !== v.id))} title="Remove variant" aria-label="Remove variant"
                          className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#FEE2E2] text-[#DC2626] hover:bg-[#FECACA] transition-colors cursor-pointer justify-self-end">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )
                  })}
                </div>
                <button type="button" onClick={() => setVariants((p) => [...p, newVariant()])}
                  className="px-4 py-2.5 border border-dashed border-accent/70 bg-white hover:bg-accent/15 rounded-xl text-[10px] font-black uppercase tracking-wider text-accent-dark inline-flex items-center gap-1.5 transition-colors cursor-pointer">
                  <Plus className="w-3.5 h-3.5" /> Add Variant
                </button>
                <p className={pfHint}>
                  Barcodes for each size / colour are made from Inventory → Show variants. Each variant needs a price; cost is optional. Blank alert uses the default in Inventory → Stock Alert. The dot shows green (in stock), amber (low) or red (out). Product stock is the total of all variants.
                </p>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm flex items-center justify-between gap-3">
            <Section n="4" title="Show In Billing Panel" sub="Turn off to hide it from billing (it stays in Inventory)" />
            <Switch on={showInBilling} onClick={() => setShowInBilling(!showInBilling)} />
          </section>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-black/10 bg-white px-5 py-3.5 shrink-0">
          <button type="button" onClick={onClose}
            className="px-5 py-2.5 rounded-xl border border-black/10 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer">
            Cancel
          </button>
          <button type="button" onClick={() => void save()} disabled={saving}
            className="px-6 py-2.5 rounded-xl bg-accent-dark hover:brightness-90 text-white text-[11px] font-black uppercase tracking-wider transition-colors shadow-sm cursor-pointer flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <PackagePlus className="w-4 h-4" />}
            {editing ? 'Save Changes' : 'Save Product'}
          </button>
        </div>
      </div>
    </div>
  )
}
