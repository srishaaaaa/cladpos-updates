import React, { Fragment, useState, useMemo, useEffect, useRef } from 'react'
import { X, Search, ShoppingBag, Edit2, Trash2, RefreshCw, Check } from 'lucide-react'
import { useProductStore, type Product } from '../store/store'
import { supabase } from '../lib/supabase'
import { useDebouncedValue } from '../lib/debounce'

interface CatalogModalProps {
  isOpen: boolean
  onClose: () => void
  onAdd: (product: Product) => void
  /** several ticked products added in one go */
  onAddMany?: (products: Product[]) => void
  /** 'popover': a dropdown under the row's Catalog button (its parent must be relative) */
  variant?: 'modal' | 'popover'
}

type CategoryOption = { id: string | number; name_en: string; is_active?: boolean; sort_order?: number }

export default function CatalogModal({ isOpen, onClose, onAdd, onAddMany, variant = 'modal' }: CatalogModalProps) {
  const popover = variant === 'popover'
  const boxRef = useRef<HTMLDivElement>(null)
  // a dropdown closes on a click outside it or on Escape
  useEffect(() => {
    if (!isOpen || !popover) return
    const down = (e: MouseEvent) => {
      const t = e.target as Node
      if (boxRef.current?.contains(t)) return
      if ((t as HTMLElement).closest?.('[data-catalog-toggle]')) return
      onClose()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [isOpen, popover, onClose])
  const { fetchProducts, products, loading, error } = useProductStore()
  const [search, setSearch] = useState('')
  const [debouncedSearch] = useDebouncedValue(search, 300)
  const [activeCategory, setActiveCategory] = useState('All')
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [editForm, setEditForm] = useState({ name: '', category: '', price: '' })
  const [editLoading, setEditLoading] = useState(false)
  const [editError, setEditError] = useState('')
  const [categoryOptions, setCategoryOptions] = useState<CategoryOption[]>([])
  const [picks, setPicks] = useState<string[]>([])
  const togglePick = (id: string) => setPicks(cur => (cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]))

  useEffect(() => {
    if (isOpen) void fetchProducts(true)
  }, [isOpen, fetchProducts])

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    const loadCategories = async () => {
      const { data } = await supabase
        .from('categories')
        .select('id, name_en, is_active, sort_order')
        .order('sort_order')
      if (!cancelled) setCategoryOptions((data || []) as CategoryOption[])
    }
    void loadCategories()
    return () => { cancelled = true }
  }, [isOpen])

  const categories = useMemo(() => {
    // Only show active categories, in dashboard sort_order
    const activeCats = categoryOptions
      .filter(c => c.is_active !== false)
      .map(c => c.name_en.trim())
      .filter(Boolean)

    // Ensure any category attached to active products (such as Unregistered) is available
    products.forEach(p => {
      const catName = (p.category || '').trim()
      if (p.isActive && catName && !activeCats.includes(catName)) {
        activeCats.push(catName)
      }
    })

    return ['All', ...activeCats]
  }, [categoryOptions, products])

  const allCategoryOptions = useMemo(() => {
    const merged = new Map<string, CategoryOption>()
    categoryOptions
      .filter(category => category.name_en.trim().toLowerCase() !== 'manual')
      .forEach(category => merged.set(category.name_en.trim().toLowerCase(), category))
    products.filter(product => product.isActive && product.category.trim()).forEach(product => {
      const key = product.category.trim().toLowerCase()
      if (key === 'manual') return
      if (!merged.has(key)) merged.set(key, { id: product.categoryId || `product-category-${key}`, name_en: product.category.trim() })
    })
    return Array.from(merged.values()).sort((a, b) => a.name_en.localeCompare(b.name_en))
  }, [categoryOptions, products])

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase()
    let src = products.filter(p => p.isActive && p.showInBilling !== false)
    if (activeCategory !== 'All') src = src.filter(p => p.category === activeCategory)
    if (q) src = src.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.nameTa || '').toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    )
    // listed category by category, in the dashboard order, others last
    const rank = (c: string) => { const i = categories.indexOf(c); return i < 0 ? 9999 : i }
    return [...src].sort((a, b) => rank(a.category) - rank(b.category))
  }, [products, debouncedSearch, activeCategory, categories])

  const addPicked = () => {
    const list = picks.map(id => products.find(p => String(p.id) === id)).filter((p): p is Product => !!p)
    if (!list.length) return
    if (onAddMany) onAddMany(list)
    else list.forEach(onAdd)
    setPicks([])
  }

  const startEdit = (p: Product) => {
    setEditingProduct(p)
    setEditForm({ name: p.name, category: p.category, price: String(p.price) })
    setEditError('')
  }

  const cancelEdit = () => {
    setEditingProduct(null)
    setEditError('')
  }

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingProduct) return
    if (!editForm.name.trim()) { setEditError('Name is required'); return }
    setEditLoading(true)
    setEditError('')
    const selectedCategory = allCategoryOptions.find(c => c.name_en.trim().toLowerCase() === editForm.category.trim().toLowerCase())
    if (!selectedCategory) { setEditError('Select a valid category'); setEditLoading(false); return }
    const categoryName = selectedCategory.name_en.trim()
    const { error } = await supabase.from('products').update({
      name: editForm.name.trim(),
      category: categoryName,
      category_id: selectedCategory.id,
      price: Number(editForm.price),
    }).eq('id', editingProduct.id)
    if (error) { setEditError(error.message); setEditLoading(false); return }
    await fetchProducts(true)
    setEditLoading(false)
    cancelEdit()
  }

  const handleDelete = async (p: Product) => {
    if (!window.confirm(`Delete "${p.name}"? This will deactivate it.`)) return
    await supabase.from('products').update({ is_active: false }).eq('id', p.id)
    await fetchProducts(true)
  }

  if (!isOpen) return null

  const panel = (
      <div ref={boxRef} className={popover
        ? `absolute z-[80] top-full left-0 mt-1 w-full ${editingProduct ? 'sm:w-[26rem]' : 'sm:w-80'} max-w-[calc(100vw-2.5rem)] flex min-h-0 flex-col bg-white border-2 border-black/10 rounded-lg shadow-2xl overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150`
        : `bg-white rounded-xl w-full ${editingProduct ? 'max-w-lg' : 'max-w-md'} flex min-h-0 flex-col shadow-2xl overflow-hidden border-2 border-black/10 max-h-[calc(100dvh-1rem)] sm:max-h-[80vh]`}>

        {editingProduct ? (
          <>
            <div className={`flex items-center justify-between border-b border-[#E5E7EB]/40 bg-[#FCFCFC] ${popover ? 'px-4 py-3' : 'p-6'}`}>
              <h2 className={`${popover ? 'text-sm' : 'text-xl'} font-black text-[#111111]`}>Edit Product</h2>
              <button onClick={cancelEdit} className="p-2 rounded-xl hover:bg-black/5 text-[#374151]">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={saveEdit} className={`${popover ? 'p-4' : 'p-6'} flex flex-col gap-4`}>
              {editError && <div className="text-red-500 text-sm font-bold bg-red-50 p-3 rounded-xl">{editError}</div>}
              <div>
                <label className="block text-[10px] font-black text-[#374151] tracking-wider uppercase mb-1.5">Product Name</label>
                <input type="text" value={editForm.name}
                  onChange={e => setEditForm({...editForm, name: e.target.value})}
                  className="w-full px-4 py-3 bg-[#FCFCFC] border border-[#E5E7EB]/60 rounded-xl focus:outline-none focus:border-accent text-[13px] font-bold" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black text-[#374151] tracking-wider uppercase mb-1.5">Category</label>
                  <select value={editForm.category}
                    onChange={e => setEditForm({...editForm, category: e.target.value})}
                    className="w-full min-w-0 h-10 px-3 bg-[#FCFCFC] border border-[#E5E7EB]/60 rounded-xl focus:outline-none focus:border-accent text-xs sm:text-[13px] font-semibold touch-manipulation cursor-pointer">
                    <option value="">Select category</option>
                    {allCategoryOptions.map(category => <option key={category.id} value={category.name_en}>{category.name_en}</option>)}
                    {!allCategoryOptions.some(category => category.name_en === editForm.category) && editForm.category && (
                      <option value={editForm.category}>{editForm.category}</option>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-black text-[#374151] tracking-wider uppercase mb-1.5">Price (₹)</label>
                  <input type="number" value={editForm.price}
                    onChange={e => setEditForm({...editForm, price: e.target.value})}
                    className="w-full h-10 px-3.5 bg-[#FCFCFC] border border-[#E5E7EB]/60 rounded-xl focus:outline-none focus:border-accent text-xs sm:text-[13px] font-semibold text-right placeholder:text-gray-400 placeholder:font-normal" placeholder="0.00" />
                </div>
              </div>
              <button type="submit" disabled={editLoading}
                className="mt-4 w-full h-10 bg-accent hover:bg-[#065F46] text-white rounded-xl text-xs sm:text-[13px] font-bold uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer">
                {editLoading ? 'Saving...' : 'Save Changes'}
              </button>
            </form>
          </>
        ) : (
          <>
            <div className="p-2.5 border-b border-black/10 bg-white flex items-center gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-black/45" />
                <input type="text" value={search} autoFocus
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search catalog items..."
                  className="w-full bg-white border border-black/10 focus:border-accent rounded-md pl-8 pr-3 py-2 text-xs font-semibold focus:outline-none transition-colors" />
              </div>
              <button type="button" onClick={() => void fetchProducts(true)} title="Refresh catalog"
                className="text-black hover:text-accent-dark p-1.5 rounded transition-colors cursor-pointer shrink-0">
                <RefreshCw size={14} className={loading ? 'animate-spin text-accent-dark' : ''} />
              </button>
              <button type="button" onClick={onClose} aria-label="Close" className="text-black hover:text-accent-dark p-1.5 rounded transition-colors cursor-pointer shrink-0">
                <X size={16} />
              </button>
            </div>
            {categories.length > 1 && (
              <select value={activeCategory} onChange={e => setActiveCategory(e.target.value)} aria-label="Category"
                className="w-full border-b border-black/10 bg-white px-3 py-2 text-xs font-bold cursor-pointer focus:outline-none">
                {categories.map(cat => <option key={cat} value={cat}>{cat === 'All' ? 'All categories' : cat}</option>)}
              </select>
            )}
            <div className={`min-h-0 flex-1 overflow-y-auto bg-white ${popover ? 'max-h-64' : ''}`}>
              {loading && products.length === 0 ? (
                <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-black/60">
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-black/10 border-t-accent" />
                  <p className="text-xs font-bold">Loading catalog…</p>
                </div>
              ) : error ? (
                <div className="flex min-h-48 flex-col items-center justify-center gap-2 px-4 text-center text-red-500">
                  <p className="text-xs font-bold">Unable to load catalog items.</p>
                  <button type="button" onClick={() => void fetchProducts(true)} className="rounded-md bg-accent-dark px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-white cursor-pointer">Try again</button>
                </div>
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center justify-center text-black/50 py-10">
                  <ShoppingBag size={36} className="mb-3 opacity-20" />
                  <p className="text-xs font-bold">{search.trim() ? `No items match "${search.trim()}"` : 'No catalog items yet'}</p>
                </div>
              ) : (
                filtered.map((product, idx, list) => {
                  const id = String(product.id)
                  const picked = picks.includes(id)
                  const sized = !!product.hasVariants
                  return (
                    <Fragment key={id}>
                      {(idx === 0 || list[idx - 1].category !== product.category) && (
                        <div className="sticky top-0 z-10 border-y border-black/10 bg-[#F4F4F2] px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.15em] text-accent-dark">
                          {product.category || 'Other items'}
                        </div>
                      )}
                      <div className="flex items-center border-b border-black/5 last:border-0 hover:bg-black/[0.02] transition-colors">
                        <button type="button" role="checkbox" aria-checked={picked}
                          onClick={() => (sized ? onAdd(product) : togglePick(id))}
                          title={sized ? 'Pick a size' : undefined}
                          className={`relative flex-1 min-w-0 text-left pl-11 pr-3 py-2.5 flex flex-col cursor-pointer ${picked ? 'bg-accent/10' : ''}`}>
                          <span className={`absolute left-4 top-1/2 -translate-y-1/2 flex h-4 w-4 items-center justify-center rounded border ${picked ? 'border-accent-dark bg-accent-dark text-white' : 'border-black/30 bg-white text-transparent'}`}>
                            <Check size={11} strokeWidth={3.5} />
                          </span>
                          <span className="text-xs font-bold text-black [overflow-wrap:anywhere]">{product.name}</span>
                          {product.nameTa && <span className="text-[10px] font-semibold text-black/60 mt-0.5 [overflow-wrap:anywhere]">{product.nameTa}</span>}
                          <span className="mt-0.5 flex items-center gap-1.5 text-[10px] font-bold text-accent-dark">
                            ₹{product.offerPrice || product.price}
                            {sized && <span className="rounded bg-black/5 px-1.5 py-px text-[9px] font-black uppercase tracking-wider text-black/60">Sizes</span>}
                          </span>
                        </button>
                        <div className="flex shrink-0">
                          <button type="button" onClick={() => startEdit(product)} title="Edit item"
                            className="px-2.5 py-2.5 text-black/70 hover:text-black transition-colors cursor-pointer">
                            <Edit2 size={14} />
                          </button>
                          <button type="button" onClick={() => void handleDelete(product)} title="Delete item"
                            className="px-2.5 py-2.5 text-black/70 hover:text-[#DC2626] transition-colors cursor-pointer">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </Fragment>
                  )
                })
              )}
            </div>
            <div className="flex items-center gap-2 border-t border-black/10 bg-white p-2">
              {picks.length > 0 && (
                <button type="button" onClick={() => setPicks([])}
                  className="px-3 py-2 rounded-md text-[10px] font-bold uppercase tracking-wider text-black/60 hover:text-black cursor-pointer">
                  Clear
                </button>
              )}
              <button type="button" disabled={picks.length === 0} onClick={addPicked}
                className="flex-1 rounded-md bg-accent-dark py-2.5 text-[10px] font-black uppercase tracking-wider text-white disabled:cursor-not-allowed disabled:bg-gray-300 cursor-pointer">
                {picks.length === 0 ? 'Tick products to add' : `Add ${picks.length} product${picks.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </>
        )}

      </div>
  )

  return popover ? panel : (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      {panel}
    </div>
  )
}
