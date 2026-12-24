import { useEffect, useState, useCallback } from 'react'
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import { supabase, isSupabaseConfigured } from '../lib/supabase'
import { advanceReceiptRows } from '../lib/advanceDocs'
import { Invoice } from '../components/Invoice'
import { useAdminAuthStore } from '../store/store'
import { Printer, ArrowLeft, RefreshCw, Search, Copy, Check } from 'lucide-react'
import { invoicePropsFromRow, printInvoice } from '../lib/invoicePrint'
import { isUuid, formatInvoiceNo } from '../lib/retail'

export function extractInvoiceCandidates(rawInput: string): string[] {
  if (!rawInput) return []
  let decoded = rawInput
  try {
    decoded = decodeURIComponent(rawInput)
  } catch {
    decoded = rawInput
  }

  // Strip zero-width chars, spaces, quotes
  const trimmed = decoded.replace(/[\u200B-\u200D\uFEFF]/g, '').trim()
  // Strip leading punctuation: #, @, :, -, /, \
  const clean = trimmed.replace(/^[#@:\-/\\]+/, '').replace(/[/.,\s\\]+$/, '').trim()

  const set = new Set<string>()

  if (trimmed) set.add(trimmed)
  if (clean) set.add(clean)

  // Strip INV or INV- or INV_
  const strippedInv = clean.replace(/^INV[-_ ]?/i, '').trim()
  if (strippedInv) {
    set.add(strippedInv)
  }

  // Check for any digits
  const digitMatches = clean.match(/\d+/g)
  if (digitMatches) {
    const joinedDigits = digitMatches.join('')
    const intVal = parseInt(joinedDigits, 10)

    set.add(joinedDigits)
    if (joinedDigits.length < 8) {
      set.add(joinedDigits.padStart(8, '0'))
    }
    if (!isNaN(intVal)) {
      const intStr = String(intVal)
      set.add(intStr)
      set.add(intStr.padStart(8, '0'))
      set.add('INV' + intStr.padStart(8, '0'))
      set.add('INV-' + intStr.padStart(8, '0'))
      set.add('INV' + intStr)
      set.add('INV-' + intStr)
    }
  }

  try {
    const formatted = formatInvoiceNo(clean)
    if (formatted) set.add(formatted)
  } catch {}

  // Also include uppercase/lowercase versions of candidates
  const candidates = Array.from(set).map(s => s.trim()).filter(Boolean)
  const expanded = new Set<string>(candidates)
  for (const c of candidates) {
    if (c.toUpperCase() !== c) expanded.add(c.toUpperCase())
    if (c.toLowerCase() !== c) expanded.add(c.toLowerCase())
  }

  return Array.from(expanded)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function transformAdvanceOrderToInvoice(adv: any) {
  const items = Array.isArray(adv.products) && adv.products.length > 0
    ? adv.products
    : [
        {
          name: adv.product_name || 'Advance Order Item',
          quantity: 1,
          base_price: adv.total_amount,
          line_total: adv.total_amount,
          unit: 'piece',
          unit_type: 'unit',
          source: 'advance_order',
          category: adv.category || '',
        },
      ]

  return {
    id: adv.id,
    invoice_no: adv.invoice_number || adv.deposit_id,
    customer_name: adv.customer_name || 'Valued Customer',
    phone: adv.phone || '',
    address: adv.address || '',
    remarks: adv.remarks || '',
    items,
    subtotal: adv.total_amount || 0,
    shipping: 0,
    total: adv.total_amount || 0,
    status: adv.status || 'completed',
    order_mode: 'offline',
    order_type: 'advance_order',
    delivery_charge: 0,
    discount_amount: 0,
    manual_discount_amount: 0,
    total_gst: 0,
    gst_amount: 0,
    payment_mode: adv.final_payment_method || 'cash',
    payment_method: adv.final_payment_method || 'cash',
    created_at: adv.created_at,
    updated_at: adv.updated_at,
    // still open: shown as the advance receipt (advance paid, balance, due date)
    advance_receipt: adv.status === 'completed' ? null : adv,
  }
}

export default function DigitalInvoice() {
  const { id } = useParams()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [invoice, setInvoice] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [copied, setCopied] = useState(false)
  const isStaff = useAdminAuthStore((state) => state.isLoggedIn)

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1)
    } else {
      navigate('/dashboard')
    }
  }

  // Resolve target identifier from param, hash, or search query
  const getEffectiveIdentifier = useCallback((): string => {
    if (id && id.trim()) return id.trim()

    // Check location hash (e.g. /invoice#INV00000069 or /invoice/#INV00000069)
    if (location.hash) {
      const cleanHash = location.hash.replace(/^[#/]+/, '').trim()
      if (cleanHash) return cleanHash
    }

    // Check query params (?id=... or ?inv=... or ?no=... or ?invoice=...)
    const queryId =
      searchParams.get('id') ||
      searchParams.get('inv') ||
      searchParams.get('no') ||
      searchParams.get('invoice')
    if (queryId && queryId.trim()) return queryId.trim()

    return ''
  }, [id, location.hash, searchParams])

  const findInvoiceRow = useCallback(async (candidates: string[]) => {
    if (!isSupabaseConfigured) {
      throw new Error('Database connection not configured')
    }

    // Tier 1: Try RPC get_public_invoice_by_number with all candidate strings
    for (const c of candidates) {
      try {
        const { data, error } = await supabase.rpc('get_public_invoice_by_number', { p_invoice_no: c })
        if (!error && data) {
          const row = Array.isArray(data) ? data[0] : data
          if (row && typeof row === 'object' && ('id' in row || 'invoice_no' in row)) {
            return row
          }
        }
      } catch {
        // Fall through to next candidate / tier
      }
    }

    // Tier 2: Direct orders table query (exact match on invoice_no)
    for (const c of candidates) {
      try {
        const { data, error } = await supabase.from('orders').select('*').eq('invoice_no', c).maybeSingle()
        if (!error && data) return data
      } catch {
        // Fall through
      }
    }

    // Tier 3: Case-insensitive match on orders table
    for (const c of candidates) {
      try {
        const { data, error } = await supabase.from('orders').select('*').ilike('invoice_no', c).maybeSingle()
        if (!error && data) return data
      } catch {
        // Fall through
      }
    }

    // Tier 4: Query by ID (if candidate is UUID)
    for (const c of candidates) {
      if (isUuid(c)) {
        try {
          const { data, error } = await supabase.from('orders').select('*').eq('id', c).maybeSingle()
          if (!error && data) return data
        } catch {
          // Fall through
        }
      }
    }

    // Tier 5: Query advance_orders table (by deposit_id or invoice_number)
    for (const c of candidates) {
      try {
        const { data, error } = await supabase
          .from('advance_orders')
          .select('*')
          .or(`deposit_id.eq.${c},invoice_number.eq.${c},deposit_id.ilike.${c},invoice_number.ilike.${c},legacy_deposit_id.eq.${c}`)
          .maybeSingle()

        if (!error && data) {
          // If this advance order was completed into an order, fetch full sale order
          if (data.completed_order_id) {
            const { data: linkedOrder } = await supabase
              .from('orders')
              .select('*')
              .eq('id', data.completed_order_id)
              .maybeSingle()
            if (linkedOrder) return linkedOrder
          }
          return transformAdvanceOrderToInvoice(data)
        }
      } catch {
        // Fall through
      }
    }

    // Tier 6: Check local storage cache (for POS device or offline sync)
    try {
      const localOrdersStr = localStorage.getItem('local_orders')
      if (localOrdersStr) {
        const localOrders = JSON.parse(localOrdersStr)
        if (Array.isArray(localOrders)) {
          for (const order of localOrders) {
            for (const c of candidates) {
              if (
                order.invoice_no === c ||
                order.id === c ||
                (order.invoice_no && extractInvoiceCandidates(order.invoice_no).includes(c))
              ) {
                return order
              }
            }
          }
        }
      }
    } catch {
      // Local storage fallback optional
    }

    return null
  }, [])

  const loadInvoice = useCallback(async (customIdentifier?: string) => {
    const rawTarget = customIdentifier !== undefined ? customIdentifier : getEffectiveIdentifier()
    if (!rawTarget) {
      setError('Please provide an invoice number to view.')
      setLoading(false)
      return
    }

    setLoading(true)
    setError('')

    const candidates = extractInvoiceCandidates(rawTarget)
    setSearchInput(rawTarget.replace(/^[#\s]+/, ''))

    try {
      let row = await findInvoiceRow(candidates)

      // Automatic fast retry after 500ms (solves replication/network lag right after order creation)
      if (!row) {
        await new Promise(r => setTimeout(r, 500))
        row = await findInvoiceRow(candidates)
      }

      if (!row) {
        throw new Error(`Invoice #${rawTarget.replace(/^[#\s]+/, '')} could not be found.`)
      }

      setInvoice(row)
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message)
      } else {
        setError('The requested invoice could not be found.')
      }
    } finally {
      setLoading(false)
    }
  }, [getEffectiveIdentifier, findInvoiceRow])

  useEffect(() => {
    void loadInvoice()
  }, [loadInvoice])

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (searchInput.trim()) {
      void loadInvoice(searchInput.trim())
    }
  }

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#f9faf6] flex flex-col items-center justify-center p-4">
        <span className="w-10 h-10 border-4 border-accent-light border-t-[#0A0A0A] rounded-full animate-spin mb-4" />
        <p className="text-xs uppercase font-semibold tracking-wider text-gray-500">Loading invoice...</p>
      </div>
    )
  }

  if (error || !invoice) {
    const currentId = getEffectiveIdentifier()
    return (
      <div className="min-h-[100dvh] bg-[#f9faf6] flex flex-col items-center justify-center p-4 sm:p-6 text-center">
        <div className="w-full max-w-md bg-white rounded-2xl p-6 sm:p-8 shadow-sm border border-accent-light/40">
          <div className="w-12 h-12 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-4 font-bold text-xl">
            #
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0A0A0A] mb-2">Invoice Not Found</h1>
          <p className="text-sm text-gray-500 mb-6 leading-relaxed">
            {error || `We couldn't locate an invoice matching "${currentId}". Please verify the invoice number below.`}
          </p>

          <form onSubmit={handleSearchSubmit} className="flex gap-2 mb-4">
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="e.g. 69 or INV00000069"
              className="flex-1 px-4 py-2.5 text-sm bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent focus:border-transparent"
            />
            <button
              type="submit"
              className="px-4 py-2.5 bg-[#0A0A0A] text-accent rounded-xl font-bold text-sm hover:bg-[#1A1A1A] transition flex items-center gap-1.5 cursor-pointer"
            >
              <Search size={15} /> Find
            </button>
          </form>

          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              onClick={() => void loadInvoice()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg transition cursor-pointer"
            >
              <RefreshCw size={13} /> Try Again
            </button>
            <button
              onClick={handleBack}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0A0A0A] border border-accent-light hover:bg-amber-50 rounded-lg transition cursor-pointer"
            >
              <ArrowLeft size={13} /> Back
            </button>
          </div>
        </div>
      </div>
    )
  }

  const bill = invoice.advance_receipt
    ? { ...invoicePropsFromRow(invoice), title: 'ADVANCE RECEIPT', paymentMode: undefined, payRows: advanceReceiptRows(invoice.advance_receipt) }
    : invoicePropsFromRow(invoice)
  const copyLink = () => {
    void navigator.clipboard?.writeText(window.location.href.split('?')[0]).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }
  const plain = 'inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-zinc-200 px-3 py-1.5 text-xs font-medium transition-colors'

  return (
    <div className="flex min-h-[100dvh] flex-col items-center bg-zinc-100/70 px-3 py-8 font-sans text-zinc-900 sm:px-6 print:m-0 print:bg-white print:p-0">
      <div className="mb-4 w-full max-w-[210mm] print:hidden">
        <div className={`flex w-full flex-wrap items-center gap-3 rounded-sm border border-zinc-200/80 bg-white p-3 shadow-xs ${isStaff ? 'justify-between' : 'justify-end'}`}>
          {isStaff && (
            <button type="button" onClick={() => navigate('/dashboard')} className={`${plain} bg-zinc-50 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950`}>
              <ArrowLeft className="h-3.5 w-3.5" /> <span>Return to POS</span>
            </button>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={copyLink} className={`${plain} bg-white text-zinc-800 hover:bg-zinc-50 hover:text-zinc-950`}>
              {copied ? <Check className="h-3.5 w-3.5 text-zinc-800" /> : <Copy className="h-3.5 w-3.5 text-zinc-500" />}
              <span>{copied ? 'Copied' : 'Copy Link'}</span>
            </button>
            <button type="button" onClick={() => printInvoice(bill)} className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm bg-accent-dark px-4 py-1.5 text-xs font-semibold text-white transition hover:brightness-90">
              <Printer className="h-3.5 w-3.5" /> <span>Print</span>
            </button>
          </div>
        </div>
      </div>
      <Invoice {...bill} />
    </div>
  )
}
