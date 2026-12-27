import React, { useState, useEffect, useCallback } from 'react'
import {
  TrendingUp,
  TrendingDown,
  PackagePlus,
  ShoppingCart,
  AlertOctagon,
  Download,
  RefreshCw,
  Search,
  Calendar,
} from 'lucide-react'
import {
  inventoryService,
  type InventoryAnalyticsSummary,
  type InventoryMovement,
} from '../../services/inventoryService'
import { getDateRange } from '../../lib/dateRange'
import DateParts from '../common/DateParts'
import { useDebouncedValue } from '../../lib/debounce'

export const InventoryAnalyticsView: React.FC = () => {
  const [range, setRange] = useState<'all' | 'today' | 'week' | 'month' | 'custom'>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<InventoryAnalyticsSummary>({
    incomingStock: 0,
    unitsSold: 0,
    unitsDamaged: 0,
    unitsReturned: 0,
    netDelta: 0,
    totalMovementsCount: 0,
    movements: [],
  })
  const [filterType, setFilterType] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [debouncedSearch] = useDebouncedValue(search, 300)

  const computeDateRange = () => {
    if (range === 'all') return { start: undefined, end: undefined }
    if (range === 'custom') {
      // an empty date means no limit on that side
      return {
        start: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
        end: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
      }
    }
    const dateRange = getDateRange(range, new Date())
    return {
      start: dateRange.start?.toISOString(),
      end: dateRange.end?.toISOString(),
    }
  }

  const loadAnalytics = useCallback(async () => {
    setLoading(true)
    try {
      const { start, end } = computeDateRange()
      const res = await inventoryService.fetchInventoryAnalytics(start, end)
      setData(res)
    } catch (err) {
      console.error('Failed to load inventory analytics:', err)
    } finally {
      setLoading(false)
    }
  }, [range, from, to])

  useEffect(() => {
    void loadAnalytics()
  }, [loadAnalytics])

  // Filter movements for the table
  const filteredMovements = data.movements.filter((m) => {
    if (filterType !== 'all' && m.movement_type !== filterType) return false
    if (debouncedSearch.trim()) {
      const q = debouncedSearch.toLowerCase().trim()
      const prodName = m.product?.name?.toLowerCase() || ''
      const varName = m.variant?.variant_name?.toLowerCase() || ''
      const barcode = (m.variant?.barcode || m.product?.barcode || '').toLowerCase()
      const user = m.created_by_name?.toLowerCase() || ''
      if (!prodName.includes(q) && !varName.includes(q) && !barcode.includes(q) && !user.includes(q)) {
        return false
      }
    }
    return true
  })

  const exportCsv = () => {
    if (filteredMovements.length === 0) return
    const headers = [
      'Date & Time',
      'Movement Type',
      'Product Name',
      'Variant',
      'Barcode',
      'Qty Delta',
      'Qty Before',
      'Qty After',
      'Created By',
      'Note',
    ]

    const rows = filteredMovements.map((m) => [
      new Date(m.created_at).toLocaleString(),
      m.movement_type,
      `"${(m.product?.name || 'Unknown').replace(/"/g, '""')}"`,
      `"${(m.variant?.variant_name || '').replace(/"/g, '""')}"`,
      m.variant?.barcode || m.product?.barcode || '',
      m.quantity_delta,
      m.quantity_before,
      m.quantity_after,
      `"${(m.created_by_name || '').replace(/"/g, '""')}"`,
      `"${(m.note || '').replace(/"/g, '""')}"`,
    ])

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n')

    const encodedUri = encodeURI(csvContent)
    const link = document.createElement('a')
    link.setAttribute('href', encodedUri)
    link.setAttribute('download', `CLAD_Inventory_Movements_${range}_${Date.now()}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const getMovementBadge = (type: InventoryMovement['movement_type']) => {
    switch (type) {
      case 'INITIAL_BARCODE_STOCK':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-50 text-blue-800 border border-blue-200">INTAKE</span>
      case 'RESTOCK':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-800 border border-emerald-200">RESTOCK</span>
      case 'SALE':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-purple-50 text-purple-800 border border-purple-200">SALE</span>
      case 'RETURN':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-50 text-indigo-800 border border-indigo-200">RETURN</span>
      case 'DAMAGE':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-red-50 text-red-800 border border-red-200">DAMAGE</span>
      default:
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-gray-100 text-gray-700">{type}</span>
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-[28px] font-black tracking-tight text-black">Stock Movements</h2>
        <p className="mt-1 text-xs font-semibold text-black">Every change to stock — restocks, sales, returns, losses and counts — with before and after levels.</p>
      </div>

      {/* RANGE + EXPORTS */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-black/10 bg-gray-50 p-1">
          {([['all', 'All Time'], ['today', 'Today'], ['week', 'This Week'], ['month', 'This Month']] as const).map(([k, label]) => (
            <button key={k} type="button" onClick={() => setRange(k)}
              className={`rounded-lg px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer ${range === k ? 'bg-accent-dark text-white shadow-sm' : 'text-black hover:bg-white'}`}>
              {label}
            </button>
          ))}
          <button type="button" onClick={() => setRange('custom')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer ${range === 'custom' ? 'bg-accent-dark text-white shadow-sm' : 'text-black hover:bg-white'}`}>
            <Calendar size={13} /> Custom Range
          </button>
          {range === 'custom' && (
            <span className="flex items-center gap-1.5 px-1 whitespace-nowrap">
              <DateParts value={from} onChange={setFrom} />
              <span className="text-xs text-gray-500">to</span>
              <DateParts value={to} onChange={setTo} />
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={loadAnalytics} disabled={loading} title="Refresh"
            className="rounded-lg border border-black/10 bg-white p-2 text-black hover:bg-gray-50 disabled:opacity-50 cursor-pointer">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
          <button type="button" onClick={exportCsv} disabled={filteredMovements.length === 0} title="Export the stock movements"
            className="flex items-center gap-1.5 rounded-lg bg-accent-dark px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-white hover:brightness-95 disabled:opacity-40 cursor-pointer">
            <Download size={14} /> Movements CSV
          </button>
        </div>
      </div>

      {/* KPI Cards (Exact Stock Math) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        {/* Incoming / Restocked Stock */}
        <div className="bg-white border border-black/10 rounded-2xl p-4 shadow-sm flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center font-black">
            <PackagePlus size={20} />
          </div>
          <div>
            <div className="text-[10px] font-black uppercase tracking-wider text-gray-500">
              Incoming Stock
            </div>
            <div className="text-xl font-black text-emerald-700">
              +{data.incomingStock} Units
            </div>
          </div>
        </div>

        {/* Units Sold */}
        <div className="bg-white border border-black/10 rounded-2xl p-4 shadow-sm flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 flex items-center justify-center font-black">
            <ShoppingCart size={20} />
          </div>
          <div>
            <div className="text-[10px] font-black uppercase tracking-wider text-gray-500">
              Units Sold (POS)
            </div>
            <div className="text-xl font-black text-purple-700">
              {data.unitsSold} Units
            </div>
          </div>
        </div>

        {/* Units Damaged / Lost */}
        <div className="bg-white border border-black/10 rounded-2xl p-4 shadow-sm flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-red-50 text-red-700 border border-red-200 flex items-center justify-center font-black">
            <AlertOctagon size={20} />
          </div>
          <div>
            <div className="text-[10px] font-black uppercase tracking-wider text-gray-500">
              Lost / Damaged
            </div>
            <div className="text-xl font-black text-red-700">
              {data.unitsDamaged} Units
            </div>
          </div>
        </div>

        {/* Net Movement Delta */}
        <div className="bg-white border border-black/10 rounded-2xl p-4 shadow-sm flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-accent-dark text-white flex items-center justify-center font-black">
            {data.netDelta >= 0 ? <TrendingUp size={20} /> : <TrendingDown size={20} />}
          </div>
          <div>
            <div className="text-[10px] font-black uppercase tracking-wider text-gray-500">
              Net Stock Delta
            </div>
            <div className={`text-xl font-black ${data.netDelta >= 0 ? 'text-black' : 'text-amber-700'}`}>
              {data.netDelta > 0 ? `+${data.netDelta}` : data.netDelta} Units
            </div>
          </div>
        </div>
      </div>

      {/* Movement Ledger Table Section */}
      <div className="bg-white border border-black/10 rounded-2xl overflow-hidden shadow-sm flex flex-col">
        {/* Table Filter Bar */}
        <div className="p-4 border-b border-black/10 bg-[#FCFCFC] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h4 className="text-xs font-black uppercase tracking-wider text-gray-800">
              Movement Audit Ledger ({filteredMovements.length})
            </h4>
          </div>

          <div className="flex items-center gap-2">
            {/* Search */}
            <div className="relative flex-1 sm:w-56">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Search ledger..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-10 pr-3 py-1.5 rounded-lg border border-black/10 bg-white text-[11px] sm:text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal outline-none focus:border-accent"
              />
            </div>

            {/* Type Filter */}
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-black/10 bg-white text-[11px] sm:text-xs font-semibold text-gray-800 outline-none"
            >
              <option value="all">All Types</option>
              <option value="INITIAL_BARCODE_STOCK">Intake</option>
              <option value="RESTOCK">Restock</option>
              <option value="SALE">Sale</option>
              <option value="RETURN">Return</option>
              <option value="DAMAGE">Damage</option>
            </select>
          </div>
        </div>

        {/* Ledger Rows */}
        {filteredMovements.length === 0 ? (
          <div className="p-12 text-center text-gray-400 text-xs font-bold">
            No stock movements recorded for the selected period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-white border-b border-black/10 text-[10px] font-black uppercase tracking-wider text-gray-600">
                <tr>
                  <th className="p-3">Date &amp; Time</th>
                  <th className="p-3">Type</th>
                  <th className="p-3">Product / Variant</th>
                  <th className="p-3 whitespace-nowrap ">Barcode</th>
                  <th className="p-3 text-center">Qty Delta</th>
                  <th className="p-3 text-center">Before → After</th>
                  <th className="p-3">User</th>
                  <th className="p-3">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredMovements.map((m) => (
                  <tr key={m.id} className="hover:bg-black/5 transition-colors">
                    <td className="p-3 font-mono text-[11px] text-gray-500 whitespace-nowrap">
                      {new Date(m.created_at).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {getMovementBadge(m.movement_type)}
                    </td>
                    <td className="p-3">
                      <div className="font-bold text-gray-900 truncate max-w-xs">
                        {m.product?.name || `Product #${m.product_id}`}
                      </div>
                      {m.variant?.variant_name && (
                        <div className="text-[10px] font-semibold text-gray-500">
                          Size / Variant: {m.variant.variant_name}
                        </div>
                      )}
                    </td>
                    <td className="p-3 font-mono text-xs font-bold text-gray-700 whitespace-nowrap select-all">
                      {m.variant?.barcode || (m.variant_id ? '' : m.product?.barcode) || '—'}
                    </td>
                    <td className="p-3 text-center font-black">
                      <span
                        className={
                          m.quantity_delta > 0
                            ? 'text-emerald-700'
                            : m.quantity_delta < 0
                            ? 'text-red-600'
                            : 'text-gray-500'
                        }
                      >
                        {m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                      </span>
                    </td>
                    <td className="p-3 text-center font-mono text-xs text-gray-600 whitespace-nowrap">
                      {m.quantity_before} → <strong className="text-black">{m.quantity_after}</strong>
                    </td>
                    <td className="p-3 text-gray-600 font-semibold text-[11px]">
                      {m.created_by_name || 'Admin'}
                    </td>
                    <td className="p-3 text-gray-500 text-[11px] truncate max-w-xs">
                      {m.note || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
