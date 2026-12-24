import React, { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, Calendar, Tag, AlertCircle, Edit2, Plus } from 'lucide-react'
import { expenseService, type ExpenseCategory, type ExpenseRecord } from '../../services/expenseService'
import { useVisualViewportHeight } from '../../hooks/useVisualViewportHeight'
import { lockScroll, unlockScroll } from '../../lib/scrollLock'

/** Payment modes offered for an expense (same list as Mr. Black). */
export const EXPENSE_PAYMENT_MODES = ['CASH', 'UPI', 'CARD', 'BANK', 'OTHER'] as const

/** An expense keeps "What for?" on the first line of its description and the notes after it. */
export function splitExpenseText(description?: string | null): { title: string; notes: string } {
  const text = (description || '').trim()
  const i = text.indexOf('\n')
  return i < 0 ? { title: text, notes: '' } : { title: text.slice(0, i).trim(), notes: text.slice(i + 1).trim() }
}
const joinExpenseText = (title: string, notes: string) => [title.trim(), notes.trim()].filter(Boolean).join('\n')
const modeOf = (m?: string | null) => {
  const u = String(m || 'cash').toUpperCase()
  return u === 'BANK_TRANSFER' ? 'BANK' : (EXPENSE_PAYMENT_MODES as readonly string[]).includes(u) ? u : 'OTHER'
}

interface RecordExpenseModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: (savedExpense: ExpenseRecord) => void
  categories: ExpenseCategory[]
  expenseToEdit?: ExpenseRecord | null
  /** show the form as a card on the page instead of a window */
  inline?: boolean
  onManageCategories?: () => void
}

export const RecordExpenseModal: React.FC<RecordExpenseModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  categories,
  expenseToEdit,
  inline = false,
  onManageCategories,
}) => {
  const [expenseDate, setExpenseDate] = useState(() => new Date().toLocaleDateString('en-CA'))
  const [categoryId, setCategoryId] = useState<number | string>(() => categories[0]?.id || '')
  const [amount, setAmount] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [paymentMode, setPaymentMode] = useState<string>('CASH')
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  // Sync state when modal opens or expenseToEdit changes
  useEffect(() => {
    if (isOpen) {
      if (expenseToEdit) {
        setExpenseDate(expenseToEdit.expense_date)
        setCategoryId(expenseToEdit.category_id || (categories[0]?.id || ''))
        setAmount(String(expenseToEdit.amount))
        const parts = splitExpenseText(expenseToEdit.description)
        setTitle(parts.title)
        setDescription(parts.notes)
        setPaymentMode(modeOf(expenseToEdit.payment_mode))
      } else {
        setExpenseDate(new Date().toLocaleDateString('en-CA'))
        setCategoryId(categories[0]?.id || '')
        setAmount('')
        setTitle('')
        setDescription('')
        setPaymentMode('CASH')
      }
      setErrorMsg('')
    }
  }, [isOpen, expenseToEdit, categories])

  // Close on Escape key
  useEffect(() => {
    if (!isOpen || inline) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose, inline])

  // Lock background scrolling when open
  useEffect(() => {
    if (inline) return
    if (isOpen) {
      lockScroll()
    } else {
      unlockScroll()
    }
    return () => {
      unlockScroll()
    }
  }, [isOpen, inline])

  const vvh = useVisualViewportHeight()
  const modalHeightVar = vvh ? ({ '--modal-vvh': `${vvh}px` } as React.CSSProperties) : undefined

  if (!isOpen) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg('')

    const numAmount = parseFloat(amount)
    if (isNaN(numAmount) || numAmount <= 0) {
      setErrorMsg('Please enter a valid positive amount.')
      return
    }

    const selectedCategory = categories.find((c) => String(c.id) === String(categoryId))
    const categoryName = selectedCategory ? selectedCategory.name : 'Other'

    setLoading(true)
    try {
      if (expenseToEdit) {
        const updated = await expenseService.updateExpense(expenseToEdit.id, {
          expense_date: expenseDate,
          category_id: selectedCategory ? selectedCategory.id : null,
          category_name: categoryName,
          amount: numAmount,
          description: joinExpenseText(title, description),
          payment_mode: paymentMode,
        })
        onSuccess(updated)
      } else {
        const created = await expenseService.createExpense({
          expense_date: expenseDate,
          category_id: selectedCategory ? selectedCategory.id : null,
          category_name: categoryName,
          amount: numAmount,
          description: joinExpenseText(title, description),
          payment_mode: paymentMode,
          recorded_by_name: 'Admin',
        })
        onSuccess(created)
      }
      if (inline) {
        setAmount('')
        setTitle('')
        setDescription('')
        setPaymentMode('CASH')
      }
      onClose()
    } catch (err: unknown) {
      console.error('Failed to save expense:', err)
      const msg = err instanceof Error ? err.message : 'An error occurred while saving expense'
      setErrorMsg(msg)
    } finally {
      setLoading(false)
    }
  }

  const field = 'w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-semibold text-black focus:outline-none focus:border-accent placeholder:text-black/35 placeholder:font-normal'
  const label = 'block text-[9px] font-black uppercase tracking-wider text-black mb-1.5'
  if (inline) {
    return (
      <div className="bg-white border border-black/10 rounded-2xl p-5 shadow-sm h-fit">
        <h3 className="text-sm font-black text-black uppercase tracking-wider flex items-center gap-2 mb-4">
          <span className="w-1.5 h-6 bg-accent-dark rounded-full" /> Add Expense
        </h3>
        <form onSubmit={handleSubmit} className="space-y-3">
          {errorMsg && <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 p-3 rounded-xl">{errorMsg}</p>}
          <label className="block">
            <span className={label}>What for?</span>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. October shop rent" className={field} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className={label}>Amount (₹)</span>
              <input type="number" step="0.01" min="0.01" required placeholder="0.00" value={amount}
                onChange={(e) => setAmount(e.target.value)} onWheel={(e) => e.currentTarget.blur()} className={field} />
            </label>
            <label className="block">
              <span className={label}>Date</span>
              <input type="date" required value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} className={field} />
            </label>
          </div>
          <div>
            <div className="flex items-center justify-between">
              <span className={label}>Category</span>
              {onManageCategories && (
                <button type="button" onClick={onManageCategories} className="mb-1.5 flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-accent-dark cursor-pointer">
                  <Edit2 size={11} /> Manage
                </button>
              )}
            </div>
            <select aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={`${field} cursor-pointer`}>
              {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
            </select>
          </div>
          <label className="block">
            <span className={label}>Paid via</span>
            <select aria-label="Paid via" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className={`${field} cursor-pointer`}>
              {EXPENSE_PAYMENT_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={label}>Notes (optional)</span>
            <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Reference / supplier / bill no." className={field} />
          </label>
          <button type="submit" disabled={loading}
            className="w-full mt-1 bg-accent-dark hover:brightness-90 disabled:opacity-60 text-white py-3 rounded-xl font-black text-[11px] uppercase tracking-[0.1em] flex items-center justify-center gap-2 shadow-sm cursor-pointer">
            <Plus size={15} /> {loading ? 'Saving…' : 'Add Expense'}
          </button>
        </form>
      </div>
    )
  }

  const overlayStyle: React.CSSProperties = {
    ...(modalHeightVar ?? {}),
    height: vvh ? `${vvh}px` : '100dvh',
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-4 overflow-hidden animate-in fade-in duration-150"
      style={overlayStyle}
    >
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative z-10 bg-white rounded-2xl sm:rounded-2xl max-w-md w-full max-h-[92dvh] border border-black/10 shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-black/5 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2">
            {expenseToEdit ? (
              <Edit2 size={17} className="text-accent" />
            ) : (
              <Tag size={17} className="text-accent" />
            )}
            <h3 className="text-sm font-bold text-[#0A0A0A]">
              {expenseToEdit ? 'Edit Expense Record' : 'Record Expense'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-700 cursor-pointer transition-colors"
          >
            <X size={15} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden min-h-0">
          <div className="overflow-y-auto min-h-0 flex-1 p-4 sm:p-6 space-y-4">
          {errorMsg && (
            <div className="flex items-center gap-2 text-xs font-bold text-rose-800 bg-rose-50 border border-rose-200 p-3 rounded-xl">
              <AlertCircle size={15} className="text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* What for? */}
          <div>
            <label className="block text-[11px] font-bold text-gray-700 mb-1">What for?</label>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. October shop rent"
              className="w-full h-10 px-3 rounded-xl border border-black/10 bg-[#FCFCFC] text-xs font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal outline-none focus:border-accent focus:bg-white transition-all" />
          </div>

          {/* Date Picker */}
          <div>
            <label className="block text-[11px] font-bold text-gray-700 mb-1">
              Date <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full h-10 px-3 pl-9 rounded-xl border border-black/10 bg-[#FCFCFC] text-xs font-semibold text-gray-900 outline-none focus:border-accent focus:bg-white transition-all"
              />
              <Calendar size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            </div>
          </div>

          {/* Category Dropdown */}
          <div>
            <label className="block text-[11px] font-bold text-gray-700 mb-1">
              Category <span className="text-red-500">*</span>
            </label>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-black/10 bg-[#FCFCFC] text-xs font-semibold text-gray-900 outline-none focus:border-accent focus:bg-white cursor-pointer transition-all"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          {/* Amount (₹) */}
          <div>
            <label className="block text-[11px] font-bold text-gray-700 mb-1">
              Amount (₹) <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-sm text-[#0A0A0A]">
                ₹
              </span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full h-10 pl-8 pr-3 rounded-xl border border-black/10 bg-[#FCFCFC] text-xs sm:text-sm font-semibold text-gray-900 placeholder:text-gray-400 placeholder:font-normal outline-none focus:border-accent focus:bg-white transition-all [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
            </div>
          </div>

          {/* Paid via */}
          <div>
            <label className="block text-[11px] font-bold text-gray-700 mb-1">Paid via</label>
            <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-black/10 bg-[#FCFCFC] text-xs font-semibold text-gray-900 outline-none focus:border-accent focus:bg-white cursor-pointer transition-all">
              {EXPENSE_PAYMENT_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-[11px] font-bold text-gray-700 mb-1">
              Notes (optional)
            </label>
            <textarea
              rows={3}
              placeholder="Optional details (e.g. Shop electric bill, store supplies)..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full p-3 rounded-xl border border-black/10 bg-[#FCFCFC] text-xs font-normal text-gray-900 placeholder:text-gray-400 placeholder:font-normal outline-none focus:border-accent focus:bg-white resize-none transition-all"
            />
          </div>

          </div>

          {/* Sticky Modal Actions */}
          <div
            className="shrink-0 sticky bottom-0 z-20 px-5 py-3.5 bg-white border-t border-black/5 flex items-center gap-3"
            style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
          >
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 sm:h-10 rounded-xl border border-black/10 text-xs font-bold text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer min-h-[48px] sm:min-h-0 flex items-center justify-center"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-[1.5] h-11 sm:h-10 rounded-xl bg-accent-dark border border-accent-dark text-white text-xs font-bold hover:brightness-90 transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 min-h-[48px] sm:min-h-0"
            >
              {loading
                ? expenseToEdit
                  ? 'Updating...'
                  : 'Saving...'
                : expenseToEdit
                  ? 'Update Expense'
                  : 'Save Expense'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}
