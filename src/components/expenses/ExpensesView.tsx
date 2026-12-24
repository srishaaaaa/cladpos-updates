import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { Trash2, Receipt, RefreshCw, Pencil, Coins, Tag, List, Search, Wallet, Banknote } from 'lucide-react'
import {
  expenseService,
  type ExpenseCategory,
  type ExpenseRecord,
} from '../../services/expenseService'
import { buildXlsx } from '../../lib/xlsx'
import { RecordExpenseModal, splitExpenseText } from './RecordExpenseModal'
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
  const [search, setSearch] = useState('')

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

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return inPeriod
    return inPeriod.filter((e) =>
      [e.description, e.category_name, e.payment_mode, e.recorded_by_name, String(e.amount)]
        .some((v) => String(v || '').toLowerCase().includes(q)))
  }, [inPeriod, search])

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

          {/* Expense log */}
          <div className="bg-white border border-black/10 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-5 py-4 border-b border-black/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h4 className="flex items-center gap-2.5 text-base font-black uppercase tracking-wide text-black">
                <List size={18} /> Expense Log
              </h4>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <select aria-label="Filter by category" value={selectedCategoryId} onChange={(e) => setSelectedCategoryId(e.target.value)}
                  className="sm:w-56 px-4 py-2.5 rounded-xl border border-black/10 bg-[#F7F7F7] text-sm font-bold text-black outline-none focus:border-accent cursor-pointer">
                  <option value="all">All categories</option>
                  {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                </select>
                <div className="relative sm:w-56">
                  <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-black/40 pointer-events-none" />
                  <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search expenses..." aria-label="Search expenses"
                    className="w-full pl-10 pr-3 py-2.5 rounded-xl border border-black/10 bg-[#F7F7F7] text-sm text-black placeholder:text-black/40 outline-none focus:border-accent" />
                </div>
              </div>
            </div>

            {!loading && filteredExpenses.length === 0 ? (
              <div className="px-5 py-16 text-center">
                <Wallet size={34} strokeWidth={1.75} className="mx-auto text-black" />
                <p className="mt-6 text-base font-black text-black">No expenses found.</p>
                <p className="mt-1 text-sm text-gray-600">Try a different period or add a new expense.</p>
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-black/10 bg-white">
                    <th className="px-5 py-3.5 text-[11px] font-bold text-gray-600">
                      Date
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-bold text-gray-600">
                      Expense
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-bold text-gray-600">
                      Category
                    </th>
                    <th className="px-5 py-3.5 text-[11px] font-bold text-gray-600">
                      Paid via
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
                      <td colSpan={6} className="px-5 py-10 text-center text-gray-400 font-bold">
                        <RefreshCw size={20} className="animate-spin mx-auto mb-2 text-accent" />
                        Loading expenses...
                      </td>
                    </tr>
                  ) : (
                    filteredExpenses.map((exp) => (
                      <tr key={exp.id} className="hover:bg-gray-50/70 transition-colors">
                        <td className="px-5 py-3.5 font-bold text-gray-900 whitespace-nowrap">
                          {new Date(`${exp.expense_date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                        </td>
                        <td className="px-5 py-3.5 max-w-[280px]">
                          {(() => {
                            const { title, notes } = splitExpenseText(exp.description)
                            return (
                              <>
                                <p className="truncate text-sm font-bold text-black">{title || exp.category_name}</p>
                                {notes && <p className="mt-0.5 truncate text-[10px] font-semibold text-black/50">{notes}</p>}
                              </>
                            )
                          })()}
                        </td>
                        <td className="px-5 py-3.5">
                          <span className="inline-flex items-center gap-1 rounded-full border border-black/10 bg-black/5 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-black">
                            <Tag size={10} />
                            {exp.category_name}
                          </span>
                        </td>
                        <td className="px-5 py-3.5">
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-black/70">
                            <Banknote size={12} />
                            {String(exp.payment_mode || 'cash').replace('_transfer', '').toUpperCase()}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right font-black text-sm text-[#B91C1C] whitespace-nowrap">
                          − {formatCurrencyValue(exp.amount)}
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
            )}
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
