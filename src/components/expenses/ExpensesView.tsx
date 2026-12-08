import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { Trash2, Receipt, RefreshCw, Layers, Search, Pencil, Coins, Tag } from 'lucide-react'
import {
  expenseService,
  type ExpenseCategory,
  type ExpenseRecord,
} from '../../services/expenseService'
import { useDebouncedValue } from '../../lib/debounce'
import { buildXlsx } from '../../lib/xlsx'
import { RecordExpenseModal } from './RecordExpenseModal'
import { ExpenseCategoriesView } from './ExpenseCategoriesView'
import { ALL_TIME, PeriodBar, rangeFor, type PeriodState } from '../membership/filterBar'

export const ExpensesView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'expenses' | 'categories'>('expenses')
  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false)
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(null)

  // Data & Categories
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([])
  const [categories, setCategories] = useState<ExpenseCategory[]>([])
  const [loading, setLoading] = useState(false)

  // Filters
  const [period, setPeriod] = useState<PeriodState>(ALL_TIME)
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearchQuery] = useDebouncedValue(searchQuery, 300)

  const loadCategories = useCallback(async () => {
    try {
      const cats = await expenseService.getCategories()
      setCategories(cats)
    } catch (err) {
      console.warn('Failed to load categories:', err)
    }
  }, [])

  const loadExpenses = useCallback(async () => {
    setLoading(true)
    try {
      const data = await expenseService.getExpenses({
        categoryId: selectedCategoryId !== 'all' ? selectedCategoryId : undefined,
      })
      setExpenses(data)
    } catch (err) {
      console.error('Failed to load expenses:', err)
    } finally {
      setLoading(false)
    }
  }, [selectedCategoryId])

  const refreshAll = useCallback(async () => {
    await Promise.all([loadCategories(), loadExpenses()])
  }, [loadCategories, loadExpenses])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  const inPeriod = useMemo(() => {
    const range = rangeFor(period)
    if (!range) return expenses
    return expenses.filter((e) => {
      const t = new Date(`${e.expense_date}T00:00:00`).getTime()
      return t >= range.from && t <= range.to
    })
  }, [expenses, period])

  // Filter expenses list by debounced search query
  const filteredExpenses = useMemo(() => {
    const q = debouncedSearchQuery.toLowerCase().trim()
    if (!q) return inPeriod
    return inPeriod.filter(
      (e) =>
        e.description?.toLowerCase().includes(q) ||
        e.category_name?.toLowerCase().includes(q) ||
        e.payment_mode?.toLowerCase().includes(q) ||
        e.recorded_by_name?.toLowerCase().includes(q) ||
        String(e.amount).includes(q)
    )
  }, [inPeriod, debouncedSearchQuery])

  const total = useMemo(() => inPeriod.reduce((sum, e) => sum + Number(e.amount || 0), 0), [inPeriod])
  const byCategory = useMemo(() => {
    const sums = new Map<string, number>()
    for (const e of inPeriod) sums.set(e.category_name || 'Other', (sums.get(e.category_name || 'Other') || 0) + Number(e.amount || 0))
    return [...sums].sort((x, y) => y[1] - x[1])
  }, [inPeriod])

  const exportExcel = () => {
    const blob = buildXlsx({
      sheetName: 'Expenses',
      headers: ['#', 'Date', 'Category', 'Description', 'Payment Mode', 'Amount (₹)', 'Recorded By'],
      rows: filteredExpenses.map((e, i) => [i + 1, e.expense_date, e.category_name, e.description || '', e.payment_mode || '', Number(e.amount) || 0, e.recorded_by_name || '']),
      widths: [6, 14, 18, 40, 14, 14, 18],
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `expenses-${new Date().toISOString().slice(0, 10)}.xlsx`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleDeleteExpense = async (id: string) => {
    if (!window.confirm('Delete this expense record?')) return
    try {
      await expenseService.deleteExpense(id)
      setExpenses((prev) => prev.filter((e) => e.id !== id))
    } catch (err: any) {
      console.error('Failed to delete expense:', err)
      const errorMsg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err)) || 'Could not delete expense record'
      alert(`Delete Error: ${errorMsg}`)
    }
  }

  const handleExpenseSaved = (savedExpense: ExpenseRecord) => {
    setExpenses((prev) => {
      const exists = prev.some((e) => e.id === savedExpense.id)
      if (exists) {
        return prev.map((e) => (e.id === savedExpense.id ? savedExpense : e))
      }
      return [savedExpense, ...prev]
    })
    setIsRecordModalOpen(false)
    setEditingExpense(null)
  }

  const handleEditExpense = (exp: ExpenseRecord) => {
    setEditingExpense(exp)
    setIsRecordModalOpen(true)
  }

  const formatCurrencyValue = (val: number) => {
    return `₹ ${Number(val || 0).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">Expense Tracker</h2>
          <p className="text-xs text-black/70 font-semibold mt-1">Track shop spending against sales</p>
        </div>
        {activeTab === 'expenses' ? (
          <PeriodBar value={period} onChange={setPeriod} exportLabel="Export Excel" onExport={exportExcel} exportDisabled={filteredExpenses.length === 0} />
        ) : (
          <button type="button" onClick={() => setActiveTab('expenses')}
            className="rounded-xl border-2 border-accent-dark bg-white px-4 py-2.5 text-[11px] font-black uppercase tracking-wider text-accent-dark cursor-pointer">
            Back to expenses
          </button>
        )}
      </div>

      {activeTab === 'categories' ? (
        <ExpenseCategoriesView
          categories={categories}
          onCategoriesUpdated={() => {
            void loadCategories()
            void loadExpenses()
          }}
        />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              { label: 'Total Expenses', value: formatCurrencyValue(total), icon: <Coins size={20} className="text-red-600" />, tile: 'bg-red-100' },
              { label: 'Entries', value: String(inPeriod.length), icon: <Receipt size={20} className="text-blue-600" />, tile: 'bg-blue-100' },
              { label: 'Top Category', value: byCategory[0]?.[0] || '—', icon: <Tag size={20} className="text-green-600" />, tile: 'bg-green-100' },
            ].map((card) => (
              <div key={card.label} className="bg-white border border-black/10 rounded-2xl px-4 py-4 shadow-sm flex justify-between items-center gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-black text-accent-dark uppercase tracking-wider">{card.label}</p>
                  <p className="text-xl font-black text-black mt-1.5 truncate">{card.value}</p>
                </div>
                <div className={`w-10 h-10 shrink-0 rounded-lg border border-black/5 ${card.tile} flex items-center justify-center`}>{card.icon}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
            <div className="lg:col-span-2">
              <RecordExpenseModal inline isOpen onClose={() => {}} onSuccess={handleExpenseSaved} categories={categories} onManageCategories={() => setActiveTab('categories')} />
            </div>
            <div className="lg:col-span-3 bg-white border border-black/10 rounded-2xl p-5 shadow-sm">
              <h3 className="text-sm font-black text-black uppercase tracking-wider flex items-center gap-2 mb-4">
                <span className="w-1.5 h-6 bg-accent-dark rounded-full" /> Spend by Category
              </h3>
              {byCategory.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm font-bold text-black">No expenses in this period yet.</p>
                  <p className="text-xs font-semibold text-black/60 mt-1">Add your first expense to see the breakdown.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {byCategory.map(([name, amount]) => (
                    <div key={name}>
                      <div className="flex justify-between items-center gap-3 mb-1">
                        <span className="text-xs font-bold text-black flex items-center gap-1.5"><Tag size={12} className="text-accent-dark" /> {name}</span>
                        <span className="text-xs font-black text-black">{formatCurrencyValue(amount)} <span className="text-[10px] text-black/50">{total ? Math.round((amount / total) * 100) : 0}%</span></span>
                      </div>
                      <div className="h-2 rounded-full bg-black/5 overflow-hidden">
                        <div className="h-full rounded-full bg-accent-dark" style={{ width: `${(amount / (byCategory[0][1] || 1)) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Search and category filter */}
          <div className="bg-white border border-black/10 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1 min-w-0">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-black/50 pointer-events-none" />
              <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search description, category, staff, amount..."
                className="w-full pl-10 pr-3 py-2.5 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black placeholder:font-normal outline-none focus:border-accent" />
            </div>
            <select aria-label="Filter by category" value={selectedCategoryId} onChange={(e) => setSelectedCategoryId(e.target.value)}
              className="sm:w-48 px-3 py-2.5 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-accent cursor-pointer">
              <option value="all">All Categories</option>
              {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
            </select>
            <button type="button" onClick={() => void refreshAll()} title="Refresh expenses"
              className="h-10 w-10 self-center rounded-xl border border-black/10 bg-white flex items-center justify-center text-black cursor-pointer shrink-0">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>

          {/* Expenses Table */}
          <div className="bg-white border border-black/10 rounded-2xl overflow-hidden shadow-xs">
            <div className="p-5 border-b border-black/5 bg-[#FCFCFC] flex items-center justify-between">
              <h4 className="text-xs font-bold text-gray-800">
                Expense Records ({filteredExpenses.length})
              </h4>
              {selectedCategoryId !== 'all' && (
                <span className="text-[11px] font-bold text-gray-500">
                  Filtered by Category:{' '}
                  <span className="text-gray-900">
                    {categories.find((c) => String(c.id) === String(selectedCategoryId))?.name || selectedCategoryId}
                  </span>
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-black/10 bg-white">
                    <th className="px-5 py-3.5 text-[11px] font-bold text-gray-600">
                      Date
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-bold text-gray-600">
                      Category
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-bold text-gray-600">
                      Description
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-bold text-gray-600 text-right">
                      Amount (₹)
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-bold text-gray-600 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-10 text-center text-gray-400 font-bold">
                        <RefreshCw size={20} className="animate-spin mx-auto mb-2 text-accent" />
                        Loading expenses...
                      </td>
                    </tr>
                  ) : filteredExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-12 text-center text-gray-400 font-bold">
                        <Layers size={32} className="mx-auto mb-2 opacity-30" />
                        No expense records found matching the filters.
                      </td>
                    </tr>
                  ) : (
                    filteredExpenses.map((exp) => (
                      <tr key={exp.id} className="hover:bg-gray-50/70 transition-colors">
                        <td className="px-5 py-3.5 font-bold text-gray-900 whitespace-nowrap">
                          {exp.expense_date}
                        </td>
                        <td className="px-5 py-3.5">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-[10px] font-bold bg-white text-[#0A0A0A] border border-black/10">
                            {exp.category_name}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-gray-700 max-w-[280px] truncate">
                          {exp.description || '—'}
                        </td>
                        <td className="px-5 py-3.5 text-right font-black text-sm text-[#0A0A0A] whitespace-nowrap">
                          {formatCurrencyValue(exp.amount)}
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleEditExpense(exp)}
                              title="Edit expense"
                              aria-label="Edit expense"
                              className="w-8 h-8 rounded-md bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 inline-flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteExpense(exp.id)}
                              title="Delete expense"
                              aria-label="Delete expense"
                              className="w-8 h-8 rounded-md bg-red-700/10 hover:bg-red-700/20 text-red-700 inline-flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Record / Edit Expense Modal */}
          <RecordExpenseModal
            isOpen={isRecordModalOpen}
            onClose={() => {
              setIsRecordModalOpen(false)
              setEditingExpense(null)
            }}
            onSuccess={handleExpenseSaved}
            categories={categories}
            expenseToEdit={editingExpense}
          />
        </div>
      )}
    </div>
  )
}
