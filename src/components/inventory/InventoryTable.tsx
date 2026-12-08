import React, { useState, useEffect, useCallback } from 'react'
import { Search, SlidersHorizontal, Printer, History, AlertTriangle, Package, RefreshCw, Tag, Box, Boxes, ChevronDown, Edit2, Trash2, Download, Bell, Plus, ArrowLeft, ScanBarcode, IndianRupee } from 'lucide-react'
import { inventoryService, type InventoryStockItem } from '../../services/inventoryService'
import { CreateBarcodeModal } from '../barcode/CreateBarcodeModal'
import { BarcodePrintModal } from '../barcode/BarcodePrintModal'
import { AdjustStockModal } from './AdjustStockModal'
import { formatCurrency } from '../../lib/retail'
import { useProductStore, useAdminAuthStore } from '../../store/store'
import { useAlarmStore } from '../../store/alarmStore'
import { LowStockAlarmModal } from '../dashboard/LowStockAlarmModal'
import { StockAlertSettingsModal } from './StockAlertSettingsModal'
import { useDebouncedValue } from '../../lib/debounce'
import { CategoryManagerView } from './CategoryManagerView'
import { InventoryAnalyticsView } from './InventoryAnalyticsView'
import { buildXlsxMulti } from '../../lib/xlsx'
import { AddEditProductView } from './AddEditProductView'

type InventoryTab = 'stock' | 'products' | 'categories' | 'analytics'

export const InventoryTable: React.FC = () => {
  const role = useAdminAuthStore((state) => state.role)
  const [activeTab, setActiveTab] = useState<InventoryTab>('stock')
  const { products: storeProducts, fetchProducts } = useProductStore()
  const [items, setItems] = useState<InventoryStockItem[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [debouncedSearch] = useDebouncedValue(search, 300)
  const [filterStatus, setFilterStatus] = useState<'all' | 'in_stock' | 'low' | 'out'>('all')
  const [filterCategory, setFilterCategory] = useState('all')
  const [filterVisibility, setFilterVisibility] = useState<'all' | 'shown' | 'hidden'>('all')
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const { notifyEnabled, soundEnabled, defaultLimit } = useAlarmStore()
  // Acknowledging quiets the alarm for this visit only: it re-arms each time Inventory is opened again.
  const [alarmDismissed, setAlarmDismissed] = useState(false)
  const [showAlertSettings, setShowAlertSettings] = useState(false)

  // Modals state
  const [showReceiveModal, setShowReceiveModal] = useState(false)
  const [selectedForReceive, setSelectedForReceive] = useState<{ productId: number; variantId?: string | null } | null>(null)

  const [printModalItem, setPrintModalItem] = useState<InventoryStockItem | null>(null)
  const [adjustTarget, setAdjustTarget] = useState<{ productId: number; variantId?: string | null } | null>(null)
  const [editProductId, setEditProductId] = useState<number | string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      void fetchProducts(true)
      const data = await inventoryService.fetchInventoryItems()
      setItems(data)
    } catch (err) {
      console.error('Failed to load inventory items:', err)
    } finally {
      setLoading(false)
    }
  }, [fetchProducts])

  const handleDeleteProduct = async (productId: number, name: string) => {
    if (!window.confirm(`Delete "${name}" from inventory? This cannot be undone.`)) return
    try {
      setLoading(true)
      await inventoryService.deleteInventoryItem(productId)
      await fetchProducts(true)
      await loadData()
    } catch (err) {
      console.error('Failed to delete inventory item:', err)
      alert(`Delete Error: ${(err as { message?: string })?.message || 'Failed to delete item'}`)
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadData()
  }, [loadData])

  // Filter items for Stock Management view
  const filtered = items.filter((item) => {
    const q = debouncedSearch.toLowerCase().trim()
    const matchesSearch =
      !q ||
      item.name.toLowerCase().includes(q) ||
      (item.variant_name && item.variant_name.toLowerCase().includes(q)) ||
      (item.barcode && item.barcode.toLowerCase().includes(q)) ||
      (item.sku && item.sku.toLowerCase().includes(q)) ||
      (item.category && item.category.toLowerCase().includes(q))

    if (!matchesSearch) return false
    if (filterCategory !== 'all' && (item.category || 'General') !== filterCategory) return false
    if (filterVisibility === 'shown' && item.show_in_billing === false) return false
    if (filterVisibility === 'hidden' && item.show_in_billing !== false) return false

    const threshold = item.low_stock_threshold || defaultLimit
    if (filterStatus === 'out') return item.stock <= 0
    if (filterStatus === 'low') return item.stock <= threshold
    if (filterStatus === 'in_stock') return item.stock > threshold

    return true
  })

  // Summary Metrics
  const totalUnits = items.reduce((sum, i) => sum + i.stock, 0)
  const outOfStockCount = items.filter((i) => i.stock <= 0).length
  const lowItems = items.filter((i) => i.stock <= (i.low_stock_threshold || defaultLimit))
  const totalValuation = items.reduce((sum, i) => sum + i.stock * i.price, 0)
  const categoryNames = Array.from(new Set(items.map((i) => i.category || 'General'))).sort()
  const productCount = new Set(items.map((i) => i.product_id)).size

  const exportExcel = () => {
    const r2 = (n: number) => Math.round(n * 100) / 100
    const blob = buildXlsxMulti([{
      sheetName: 'Products',
      headers: ['#', 'Product Name', 'Size', 'Category', 'Barcode', 'Selling Price (₹)', 'Cost Price (₹)', 'Stock', 'Low Stock Alert', 'Status', 'Stock Value (₹)', 'Stock Cost (₹)'],
      rows: filtered.map((i, n) => {
        const limit = i.low_stock_threshold || defaultLimit
        const cost = i.cost_price || 0
        return [
          n + 1, i.name, i.variant_name || '', i.category || 'General', i.barcode || '', i.price, cost, i.stock, limit,
          i.stock <= 0 ? 'Out of stock' : i.stock <= limit ? 'Low stock' : 'In stock',
          r2(Math.max(0, i.stock) * i.price), r2(Math.max(0, i.stock) * cost),
        ]
      }),
      widths: [5, 30, 12, 20, 18, 17, 15, 9, 16, 14, 16, 15],
    }])
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `inventory-${new Date().toISOString().slice(0, 10)}.xlsx`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  // one row per product; a product with sizes lists them underneath
  const allByProduct = new Map<number, InventoryStockItem[]>()
  for (const i of items) allByProduct.set(i.product_id, [...(allByProduct.get(i.product_id) || []), i])
  const rows = Array.from(new Set(filtered.map((i) => i.product_id))).map((id) => ({ id, lines: allByProduct.get(id)! }))

  const limitOf = (i: InventoryStockItem) => i.low_stock_threshold || defaultLimit
  const stateOf = (i: InventoryStockItem) => (i.stock <= 0 ? 'out' : i.stock <= limitOf(i) ? 'low' : 'ok')
  const STATUS = {
    out: { label: 'Out of Stock', cls: 'bg-red-100 text-red-700 border-red-600/30', dot: 'bg-red-600', text: 'text-red-600' },
    low: { label: 'Low Stock', cls: 'bg-amber-100 text-amber-800 border-amber-500/40', dot: 'bg-amber-500', text: 'text-amber-700' },
    ok: { label: 'In Stock', cls: 'bg-green-100 text-green-800 border-green-600/40', dot: 'bg-green-600', text: 'text-black' },
  } as const

  const openBarcode = (line: InventoryStockItem) => {
    if (line.barcode) return setPrintModalItem(line)
    setSelectedForReceive({ productId: line.product_id, variantId: line.variant_id })
    setShowReceiveModal(true)
  }

  const noCodePill = (text: string) => (
    <span className="mt-0.5 inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-800">
      <ScanBarcode size={11} /> {text}
    </span>
  )
  const variantPill = (
    <span title="See each size in the rows below" className="inline-block rounded-lg border border-accent/40 bg-accent/10 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-accent-dark">Variant</span>
  )
  const actionBtn = 'flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer shrink-0'

  const lineBtn = 'inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-black/10 bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-black hover:border-accent-dark hover:text-accent-dark transition-colors cursor-pointer'
  const fieldLabel = 'block text-[9px] font-black uppercase tracking-wider text-black mb-1.5'
  const field = 'w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-accent'
  const th = 'px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider'

  interface ProductOptionType {
    id: number
    name: string
    price: number
    cost_price?: number
    barcode?: string
    stock_quantity?: number
    category?: string
    has_variants?: boolean
  }

  // Combined product options for Barcode Generator intake
  const distinctProducts: ProductOptionType[] = Array.from(
    new Map<number, ProductOptionType>([
      ...storeProducts
        .filter((p) => p.isActive !== false && p.category?.trim().toLowerCase() !== 'unregistered')
        .map(
          (p): [number, ProductOptionType] => [
            Number(p.id),
            {
              id: Number(p.id),
              name: p.name,
              price: p.price,
              cost_price: p.purchasePrice || 0,
              barcode: p.barcode,
              stock_quantity: p.stockQuantity ?? p.stock ?? 0,
              category: p.category,
              has_variants: p.hasVariants,
            },
          ]
        ),
      ...items
        .filter((i) => i.category?.trim().toLowerCase() !== 'unregistered')
        .map(
          (i): [number, ProductOptionType] => [
            i.product_id,
            {
              id: i.product_id,
              name: i.name,
              price: i.price,
              cost_price: 0,
              barcode: i.barcode || undefined,
              stock_quantity: i.stock,
              category: i.category || undefined,
              has_variants: !!i.variant_id,
            },
          ]
        ),
    ]).values()
  )

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight">Inventory</h2>
          <p className="text-xs text-black/70 font-semibold mt-1">Products, stock levels and categories in one place.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 xl:justify-end">
          <div className="inline-flex flex-wrap items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-sm">
            <span className="text-[9px] font-black text-black uppercase tracking-wider px-2">View:</span>
            {([['stock', 'Products & Stock', Box], ['analytics', 'Stock Movements', History]] as const).map(([key, label, Icon]) => (
              <button key={key} type="button" onClick={() => setActiveTab(key)}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer ${activeTab === key ? 'bg-accent-dark text-white shadow-sm' : 'text-black hover:bg-black/5'}`}>
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>
          <button type="button" onClick={exportExcel} disabled={filtered.length === 0}
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-accent-dark bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-accent-dark hover:bg-accent/10 transition-colors cursor-pointer disabled:opacity-40">
            <Download size={15} /> Export Excel
          </button>
          {role === 'admin' && (
            <button type="button" onClick={() => { setSelectedForReceive(null); setShowReceiveModal(true) }} className={lineBtn} title="Generate &amp; print barcodes for items">
              <Printer size={15} /> Barcode
            </button>
          )}
          <button type="button" onClick={() => setActiveTab('categories')} aria-pressed={activeTab === 'categories'} className={lineBtn}>
            <Tag size={15} /> Categories
          </button>
          {role === 'admin' && (
            <button type="button" onClick={() => setShowAlertSettings(true)} className={lineBtn}>
              <Bell size={15} /> Stock Alert
            </button>
          )}
          <button type="button" onClick={() => { setEditProductId(null); setActiveTab('products') }}
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-2 rounded-xl border-2 border-accent-dark bg-accent-dark px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-white hover:brightness-90 cursor-pointer">
            <Plus size={15} /> Add Product
          </button>
        </div>
      </div>

      {(activeTab === 'products' || activeTab === 'categories') && (
        <button type="button" onClick={() => setActiveTab('stock')} className={lineBtn}>
          <ArrowLeft size={15} /> Back to products
        </button>
      )}

      {/* TAB 1: STOCK MANAGEMENT VIEW */}
      {activeTab === 'stock' && (
        <div className="space-y-5 animate-in fade-in duration-150">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              { label: 'Products', value: String(productCount), sub: `${categoryNames.length} categories`, Icon: Boxes, tile: 'bg-accent/15 text-accent-dark' },
              { label: 'Units In Stock', value: totalUnits.toLocaleString('en-IN'), sub: 'Across all products', Icon: Package, tile: 'bg-blue-100 text-blue-600' },
              { label: 'Stock Value', value: formatCurrency(totalValuation), sub: 'At selling price', Icon: IndianRupee, tile: 'bg-green-100 text-green-600' },
              { label: 'Need Restock', value: String(lowItems.length), sub: outOfStockCount > 0 ? `${outOfStockCount} out of stock` : 'Low or out of stock', Icon: AlertTriangle, tile: 'bg-red-100 text-red-600' },
            ].map((c) => (
              <div key={c.label} className="flex items-center justify-between gap-2 rounded-2xl border border-black/10 bg-white px-4 py-4 shadow-sm">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-wider text-accent-dark">{c.label}</p>
                  <p className="mt-1.5 break-all text-base font-black text-black sm:text-xl">{c.value}</p>
                  <p className="text-[10px] font-semibold text-black/50">{c.sub}</p>
                </div>
                <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-black/5 ${c.tile}`}><c.Icon size={18} /></div>
              </div>
            ))}
          </div>

          {!notifyEnabled ? (
            <div className="flex items-center gap-2 rounded-2xl border border-black/10 bg-white px-4 py-2.5 text-xs font-semibold text-black/60">
              <Bell size={16} className="text-gray-400" />
              Stock alerts are switched off.
              {role === 'admin' && (
                <button type="button" onClick={() => setShowAlertSettings(true)} className="font-black text-accent-dark underline-offset-2 hover:underline cursor-pointer">Turn them on</button>
              )}
            </div>
          ) : lowItems.length > 0 ? (
            <div className="rounded-2xl border border-amber-400/40 bg-gradient-to-r from-amber-100 to-white px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white"><AlertTriangle size={16} /></span>
                <div className="min-w-0">
                  <p className="text-sm font-black text-amber-900">
                    {lowItems.length} item{lowItems.length === 1 ? '' : 's'} need restocking
                    {outOfStockCount > 0 && <span className="text-red-700"> · {outOfStockCount} out of stock</span>}
                  </p>
                  <p className="text-[11px] font-semibold text-amber-800">
                    {lowItems.slice(0, 4).map((i) => `${i.name}${i.variant_name ? ` ${i.variant_name}` : ''} (${i.stock})`).join(', ')}
                    {lowItems.length > 4 ? ` +${lowItems.length - 4} more` : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
              <button type="button" onClick={() => setFilterStatus((v) => (v === 'low' ? 'all' : 'low'))}
                className="text-[10px] font-black uppercase tracking-wider px-3 py-2 rounded-xl bg-accent-dark text-white cursor-pointer">
                {filterStatus === 'low' ? 'Show all products' : 'Show low stock only'}
              </button>
                {alarmDismissed && (
                  <button type="button" onClick={() => setAlarmDismissed(false)}
                    className="text-[10px] font-black uppercase tracking-wider px-3 py-2 rounded-xl bg-white border border-black/10 text-black hover:bg-black/5 cursor-pointer">
                    Re-arm alarm
                  </button>
                )}
              </div>
            </div>
          ) : items.length > 0 ? (
            <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
              <Bell size={16} />
              Stock alerts are on. Every product is above its alert limit.
            </div>
          ) : null}

          <div className="bg-white border border-black/10 rounded-2xl p-5 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <label className="block">
              <span className={fieldLabel}>Search Product</span>
              <span className="relative block">
                <Search size={15} className="text-black/50 absolute left-3 top-1/2 -translate-y-1/2" />
                <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, size, barcode..." className={`${field} pl-9`} />
              </span>
            </label>
            <label className="block">
              <span className={fieldLabel}>Category</span>
              <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className={`${field} cursor-pointer`}>
                <option value="all">All Categories</option>
                {categoryNames.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="block">
              <span className={fieldLabel}>Stock Status</span>
              <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)} className={`${field} cursor-pointer`}>
                <option value="all">All Stock</option>
                <option value="in_stock">In Stock</option>
                <option value="low">Low Stock</option>
                <option value="out">Out of Stock</option>
              </select>
            </label>
            <div className="flex items-end gap-2">
              <label className="block flex-1 min-w-0">
                <span className={fieldLabel}>Shown In Billing</span>
                <select value={filterVisibility} onChange={(e) => setFilterVisibility(e.target.value as typeof filterVisibility)} className={`${field} cursor-pointer`}>
                  <option value="all">All Products</option>
                  <option value="shown">Shown in Billing</option>
                  <option value="hidden">Hidden in Billing</option>
                </select>
              </label>
              <button type="button" onClick={loadData} title="Refresh stock list"
                className="h-10 w-10 shrink-0 rounded-xl border border-black/10 bg-white flex items-center justify-center text-black cursor-pointer">
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {/* Stock Table & Mobile Cards */}
          <div className="bg-white border border-black/10 rounded-2xl overflow-hidden shadow-sm">
            {loading ? (
              <div className="p-16 text-center text-gray-400 font-bold text-xs flex flex-col items-center justify-center">
                <RefreshCw size={24} className="animate-spin text-accent mb-2" />
                Loading inventory items...
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-16 text-center text-gray-400 font-bold text-xs">
                No inventory items match your search or filter.
              </div>
            ) : (
              <>
                {/* UNIFIED TABLE VIEW (Preserved on both mobile and laptop with horizontal scroll) */}
                <div className="overflow-x-auto w-full">
                  <table className="w-full min-w-[960px] text-left text-xs border-collapse whitespace-nowrap">
                    <thead className="border-b border-black/10 select-none">
                      <tr>
                        <th className={`${th} text-left min-w-[220px]`}>Product</th>
                        <th className={`${th} text-left`}>Category</th>
                        <th className={`${th} text-right`}>Stock</th>
                        <th className={`${th} text-right`}>Selling Price</th>
                        <th className={`${th} text-right`}>Stock Value</th>
                        <th className={`${th} text-left`}>Status</th>
                        <th className={`${th} text-right`}>Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/5">
                      {rows.map(({ id, lines }) => {
                        const first = lines[0]
                        const sized = !!first.variant_id
                        const open = expandedId === id
                        const total = lines.reduce((n, i) => n + i.stock, 0)
                        const state = total <= 0 ? 'out' : lines.some((i) => stateOf(i) !== 'ok') ? 'low' : 'ok'
                        const missing = lines.filter((i) => !i.barcode).length
                        return (
                        <React.Fragment key={id}>
                        <tr className="hover:bg-black/[0.03] transition-colors">
                          <td className="px-4 py-3.5 text-left align-middle">
                            <p className="text-sm font-black text-black">{first.name}</p>
                            {sized ? (
                              <>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-[10px] font-bold text-black/45">{lines.length} size{lines.length === 1 ? '' : 's'}</span>
                                  {missing > 0 && noCodePill(missing === lines.length ? 'Barcode not generated' : `${missing} without barcode`)}
                                </div>
                                <button type="button" onClick={() => setExpandedId(open ? null : id)} aria-expanded={open}
                                  className="mt-1 inline-flex items-center gap-1 rounded-md border border-accent/40 bg-accent/10 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-accent-dark hover:bg-accent/20 transition-colors cursor-pointer">
                                  {open ? 'Hide variants' : 'Show variants'}
                                  <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
                                </button>
                              </>
                            ) : first.barcode ? (
                              <p className="font-mono text-[10px] font-bold text-black/45">{first.barcode}</p>
                            ) : (
                              noCodePill('Barcode not generated')
                            )}
                          </td>
                          <td className="px-4 py-3.5 align-middle">
                            <span className="inline-block rounded-lg border border-accent/40 bg-accent/10 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-accent-dark">
                              {first.category || 'General'}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right align-middle">
                            {sized ? variantPill : (
                              <>
                                <span className={`inline-flex items-center gap-1.5 text-base font-black tabular-nums ${STATUS[state].text}`}>
                                  <span className={`h-2 w-2 rounded-full ${STATUS[state].dot}`} />
                                  {first.stock}
                                </span>
                                <span className="block text-[9px] font-semibold text-black/40">Alert at {limitOf(first)}</span>
                              </>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right align-middle">
                            {sized ? variantPill : (
                              <>
                                <p className="text-sm font-black text-accent-dark tabular-nums">{formatCurrency(first.price)}</p>
                                <p className="text-[10px] font-bold text-black/45">Cost {formatCurrency(first.cost_price || 0)}</p>
                              </>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right align-middle text-sm font-black text-black tabular-nums">
                            {sized ? variantPill : formatCurrency(Math.max(0, first.stock) * first.price)}
                          </td>
                          <td className="px-4 py-3.5 align-middle">
                            <div className="flex flex-col items-start gap-1">
                              <span className={`rounded-lg border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${STATUS[state].cls}`}>{STATUS[state].label}</span>
                              {first.show_in_billing === false && (
                                <span className="rounded-md bg-black/5 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-black/50">Hidden in billing</span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right align-middle">
                            <div className="flex items-center justify-end gap-1.5">
                              <button type="button" onClick={() => setAdjustTarget({ productId: id })} title="Adjust stock" aria-label="Adjust stock"
                                className={`${actionBtn} bg-accent/15 hover:bg-accent/30 text-accent-dark`}>
                                <SlidersHorizontal size={15} />
                              </button>
                              <button type="button" onClick={() => (sized ? setExpandedId(id) : openBarcode(first))} aria-label="Barcode labels"
                                title={sized ? 'Each size has its own barcode: open the list' : 'Print barcode labels'}
                                className={`${actionBtn} bg-black/5 hover:bg-black/10 text-black`}>
                                <ScanBarcode size={15} />
                              </button>
                              <button type="button" onClick={() => { setEditProductId(id); setActiveTab('products') }} title="Edit product" aria-label="Edit product"
                                className={`${actionBtn} bg-black/5 hover:bg-black/10 text-black`}>
                                <Edit2 size={15} />
                              </button>
                              {role === 'admin' && (
                                <button type="button" onClick={() => void handleDeleteProduct(id, first.name)} title="Delete product" aria-label="Delete product"
                                  className={`${actionBtn} bg-red-100 hover:bg-red-200 text-red-600`}>
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {sized && open && lines.map((v, vi) => {
                          const vs = STATUS[stateOf(v)]
                          return (
                            <tr key={v.id} className="bg-accent/[0.04]">
                              <td className={`px-4 py-2.5 ${vi === lines.length - 1 ? 'pb-3.5' : ''}`}>
                                <div className="pl-3 border-l-2 border-accent/60">
                                  <p className="text-xs font-black text-black">{v.variant_name}</p>
                                  {v.barcode ? <p className="font-mono text-[10px] font-bold text-black/45">{v.barcode}</p> : noCodePill('Barcode not generated')}
                                </div>
                              </td>
                              <td className="px-4 py-2.5"><span className="text-[9px] font-black uppercase tracking-wider text-black/35">Variant</span></td>
                              <td className="px-4 py-2.5 text-right">
                                <span className={`inline-flex items-center gap-1.5 text-sm font-black tabular-nums ${vs.text}`}>
                                  <span className={`h-2 w-2 rounded-full ${vs.dot}`} />
                                  {v.stock}
                                </span>
                                <span className="block text-[9px] font-semibold text-black/40">Alert at {limitOf(v)}</span>
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                <p className="text-xs font-black text-accent-dark tabular-nums">{formatCurrency(v.price)}</p>
                                <p className="text-[10px] font-bold text-black/45">Cost {formatCurrency(v.cost_price || 0)}</p>
                              </td>
                              <td className="px-4 py-2.5 text-right text-xs font-black text-black tabular-nums">{formatCurrency(Math.max(0, v.stock) * v.price)}</td>
                              <td className="px-4 py-2.5">
                                <span className={`rounded-lg border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${vs.cls}`}>{vs.label}</span>
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                <div className="flex items-center justify-end gap-1.5">
                                  <button type="button" onClick={() => setAdjustTarget({ productId: id, variantId: v.variant_id })} title={`Adjust stock for ${v.variant_name}`} aria-label={`Adjust stock for ${v.variant_name}`}
                                    className={`${actionBtn} bg-accent/15 hover:bg-accent/30 text-accent-dark`}>
                                    <SlidersHorizontal size={15} />
                                  </button>
                                  <button type="button" onClick={() => openBarcode(v)} title={v.barcode ? 'Print labels' : 'Create a barcode and print labels'}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-black/5 hover:bg-black/10 px-2.5 text-[10px] font-black uppercase tracking-wider text-black transition-colors cursor-pointer">
                                    <ScanBarcode size={14} /> {v.barcode ? 'Print' : 'Create'}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                        </React.Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ADD / EDIT PRODUCTS VIEW */}
      {activeTab === 'products' && (
        <div className="animate-in fade-in duration-150">
          <AddEditProductView
            initialProductId={editProductId}
            onStockUpdated={loadData}
          />
        </div>
      )}

      {/* TAB 3: CATEGORIES MANAGEMENT VIEW */}
      {activeTab === 'categories' && (
        <div className="animate-in fade-in duration-150">
          <CategoryManagerView />
        </div>
      )}

      {/* TAB 4: ANALYTICS & REPORTS VIEW */}
      {activeTab === 'analytics' && (
        <div className="animate-in fade-in duration-150">
          <InventoryAnalyticsView />
        </div>
      )}

      {/* Modal: Vyapar Barcode Generator Workspace */}
      {showReceiveModal && (
        <CreateBarcodeModal
          isOpen={showReceiveModal}
          onClose={() => setShowReceiveModal(false)}
          products={distinctProducts}
          preselectedProductId={selectedForReceive?.productId}
          preselectedVariantId={selectedForReceive?.variantId}
          onSuccess={loadData}
        />
      )}

      {/* Modal: Print Barcode Labels */}
      {printModalItem && (
        <BarcodePrintModal
          isOpen={!!printModalItem}
          onClose={() => setPrintModalItem(null)}
          productName={printModalItem.name}
          variantName={printModalItem.variant_name}
          barcodeValue={printModalItem.barcode || ''}
          price={printModalItem.price}
          mrp={printModalItem.offer_price}
          defaultQuantity={Math.max(1, printModalItem.stock)}
        />
      )}

      {/* Modal: Adjust Stock */}
      {adjustTarget && allByProduct.has(adjustTarget.productId) && (
        <AdjustStockModal
          items={allByProduct.get(adjustTarget.productId)!}
          initialVariantId={adjustTarget.variantId}
          onClose={() => setAdjustTarget(null)}
          onSuccess={loadData}
        />
      )}

      {showAlertSettings && <StockAlertSettingsModal onClose={() => setShowAlertSettings(false)} />}
      <LowStockAlarmModal
        items={notifyEnabled && !alarmDismissed && !loading
          ? lowItems.map((i) => ({
              id: i.id,
              name: i.variant_name ? `${i.name} (${i.variant_name})` : i.name,
              category: i.variant_name ? `${i.category || 'General'} · Size: ${i.variant_name}` : i.category,
              stock: i.stock,
              alertLimit: i.low_stock_threshold || defaultLimit,
            }))
          : []}
        sound={soundEnabled}
        onAcknowledge={() => setAlarmDismissed(true)}
      />
    </div>
  )
}
