import React, { useState, useEffect, useCallback } from 'react'
import { Search, SlidersHorizontal, Printer, History, AlertTriangle, Package, RefreshCw, Tag, Box, Boxes, Edit2, Trash2, Download, Bell, Plus, ArrowLeft, ScanBarcode, IndianRupee } from 'lucide-react'
import { inventoryService, type InventoryStockItem } from '../../services/inventoryService'
import { CreateBarcodeModal } from '../barcode/CreateBarcodeModal'
import { BarcodePrintModal } from '../barcode/BarcodePrintModal'
import { AdjustStockModal } from './AdjustStockModal'
import { StockHistoryDrawer } from './StockHistoryDrawer'
import { QuickPriceModal } from './QuickPriceModal'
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
  const [filterBarcode, setFilterBarcode] = useState<'all' | 'with' | 'without'>('all')
  const { notifyEnabled, soundEnabled, defaultLimit } = useAlarmStore()
  // Acknowledging quiets the alarm for this visit only: it re-arms each time Inventory is opened again.
  const [alarmDismissed, setAlarmDismissed] = useState(false)
  const [showAlertSettings, setShowAlertSettings] = useState(false)

  // Modals state
  const [showReceiveModal, setShowReceiveModal] = useState(false)
  const [selectedForReceive, setSelectedForReceive] = useState<{ productId: number; variantId?: string | null } | null>(null)

  const [printModalItem, setPrintModalItem] = useState<InventoryStockItem | null>(null)
  const [adjustModalItem, setAdjustModalItem] = useState<InventoryStockItem | null>(null)
  const [historyDrawerItem, setHistoryDrawerItem] = useState<InventoryStockItem | null>(null)
  const [priceModalItem, setPriceModalItem] = useState<InventoryStockItem | null>(null)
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

  const handleDeleteItem = async (item: InventoryStockItem) => {
    const itemLabel = item.variant_name ? `${item.name} (${item.variant_name})` : item.name
    if (!window.confirm(`Are you sure you want to delete "${itemLabel}" from catalog & inventory?`)) {
      return
    }

    try {
      setLoading(true)
      await inventoryService.deleteInventoryItem(item.product_id, item.variant_id)
      await fetchProducts(true)
      await loadData()
    } catch (err: any) {
      console.error('Failed to delete inventory item:', err)
      const errorMsg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err)) || 'Failed to delete item'
      alert(`Delete Error: ${errorMsg}`)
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
    if (filterBarcode === 'with' && !item.barcode) return false
    if (filterBarcode === 'without' && item.barcode) return false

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
                <option value="all">All</option>
                <option value="in_stock">In Stock</option>
                <option value="low">Low Stock</option>
                <option value="out">Out of Stock</option>
              </select>
            </label>
            <div className="flex items-end gap-2">
              <label className="block flex-1 min-w-0">
                <span className={fieldLabel}>Barcode</span>
                <select value={filterBarcode} onChange={(e) => setFilterBarcode(e.target.value as typeof filterBarcode)} className={`${field} cursor-pointer`}>
                  <option value="all">All</option>
                  <option value="with">With barcode</option>
                  <option value="without">Without barcode</option>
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
                      {filtered.map((item) => {
                        const limit = item.low_stock_threshold || defaultLimit
                        const state = item.stock <= 0 ? 'out' : item.stock <= limit ? 'low' : 'ok'
                        const status = {
                          out: { label: 'Out of Stock', cls: 'bg-red-100 text-red-700 border-red-600/30', dot: 'bg-red-600' },
                          low: { label: 'Low Stock', cls: 'bg-amber-100 text-amber-800 border-amber-500/40', dot: 'bg-amber-500' },
                          ok: { label: 'In Stock', cls: 'bg-green-100 text-green-800 border-green-600/40', dot: 'bg-green-600' },
                        }[state]
                        return (
                        <tr key={item.id} className="hover:bg-black/5 transition-colors">
                          <td className="px-4 py-3.5 text-left align-middle">
                            <p className="text-sm font-black text-black">{item.name}</p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              {item.variant_name && <span className="text-[10px] font-bold text-black/60">Size: {item.variant_name}</span>}
                              {item.barcode ? (
                                <span className="font-mono text-[10px] font-bold text-black/45">{item.barcode}</span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-800">
                                  <ScanBarcode size={11} /> Barcode not generated
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 align-middle">
                            <span className="inline-block rounded-lg border border-accent/40 bg-accent/10 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-accent-dark">
                              {item.category || 'General'}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right align-middle">
                            <span className={`inline-flex items-center gap-1.5 text-base font-black tabular-nums ${state === 'out' ? 'text-red-600' : state === 'low' ? 'text-amber-700' : 'text-black'}`}>
                              <span className={`h-2 w-2 rounded-full ${status.dot}`} />
                              {item.stock}
                            </span>
                            <span className="block text-[9px] font-semibold text-black/40">Alert at {limit}</span>
                          </td>
                          <td className="px-4 py-3.5 text-right align-middle">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <span className="text-sm font-black text-accent-dark tabular-nums">{formatCurrency(item.price)}</span>
                              <button type="button" onClick={() => setPriceModalItem(item)} title="Quick Edit Price"
                                className="p-1 rounded-md text-gray-400 hover:text-amber-800 hover:bg-amber-100/70 cursor-pointer">
                                <Edit2 size={12} />
                              </button>
                            </div>
                            {!!item.purchase_price && <span className="block text-[10px] font-bold text-black/45">Cost {formatCurrency(item.purchase_price)}</span>}
                          </td>
                          <td className="px-4 py-3.5 text-right align-middle text-sm font-black text-black tabular-nums">{formatCurrency(item.stock * item.price)}</td>
                          <td className="px-4 py-3.5 align-middle">
                            <span className={`rounded-lg border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${status.cls}`}>{status.label}</span>
                          </td>

                          {/* Actions */}
                          <td className="py-3.5 px-4 text-right align-middle whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Adjust Stock */}
                              <button
                                type="button"
                                onClick={() => setAdjustModalItem(item)}
                                className="px-2.5 py-1.5 rounded-lg border border-black/10 text-gray-700 hover:bg-gray-100 text-[11px] font-bold transition-colors cursor-pointer shrink-0"
                                title="Adjust Stock"
                              >
                                <SlidersHorizontal size={13} className="inline mr-1" />
                                Adjust
                              </button>

                              {/* Stock History */}
                              <button
                                type="button"
                                onClick={() => setHistoryDrawerItem(item)}
                                className="p-1.5 rounded-lg border border-black/10 text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer shrink-0"
                                title="Stock History"
                              >
                                <History size={14} />
                              </button>

                              {/* Print Barcode (reserves identical spacing when item has no barcode) */}
                              <button
                                type="button"
                                disabled={!item.barcode}
                                onClick={() => item.barcode && setPrintModalItem(item)}
                                className={`p-1.5 rounded-lg border transition-colors shrink-0 ${
                                  item.barcode
                                    ? 'bg-accent-dark text-white border-accent-dark hover:brightness-90 cursor-pointer'
                                    : 'invisible pointer-events-none border-transparent'
                                }`}
                                title={item.barcode ? 'Print Barcode Labels' : undefined}
                                aria-hidden={!item.barcode}
                              >
                                <Printer size={14} />
                              </button>

                              {/* Edit in Catalog */}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditProductId(item.product_id)
                                  setActiveTab('products')
                                }}
                                className="p-1.5 rounded-lg border border-black/10 text-gray-700 hover:bg-accent-dark hover:text-white hover:border-accent-dark transition-colors cursor-pointer shrink-0"
                                title={`Edit "${item.name}" in Catalog`}
                              >
                                <Edit2 size={14} />
                              </button>

                              {/* Delete Product / Variant (Admin Only) */}
                              {role === 'admin' && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteItem(item)}
                                  className="p-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer shrink-0"
                                  title={`Delete "${item.variant_name ? `${item.name} (${item.variant_name})` : item.name}"`}
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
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
      {adjustModalItem && (
        <AdjustStockModal
          isOpen={!!adjustModalItem}
          onClose={() => setAdjustModalItem(null)}
          item={adjustModalItem}
          onSuccess={loadData}
        />
      )}

      {/* Drawer: Stock History */}
      {historyDrawerItem && (
        <StockHistoryDrawer
          isOpen={!!historyDrawerItem}
          onClose={() => setHistoryDrawerItem(null)}
          item={historyDrawerItem}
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

      {/* Modal: Quick Edit Price */}
      {priceModalItem && (
        <QuickPriceModal
          isOpen={!!priceModalItem}
          item={priceModalItem}
          onClose={() => setPriceModalItem(null)}
          onSuccess={(updated) => {
            setItems((prev) =>
              prev.map((it) =>
                it.id === updated.id
                  ? {
                      ...it,
                      price: updated.price,
                      purchase_price: updated.cost_price ?? it.purchase_price,
                    }
                  : it
              )
            )
            void fetchProducts()
          }}
        />
      )}
    </div>
  )
}
