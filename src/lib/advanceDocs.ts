// The document of an advance order: the advance receipt while it is open, the final bill once completed.
import type { InvoiceItem, InvoiceProps, PayRow } from '../components/Invoice'
import { getAdvanceOrderHistory, type AdvanceOrder } from '../services/advanceOrderService'
import { invoicePropsFromRow } from './invoicePrint'
import { advanceMethodLabel } from './paymentModes'
import { formatCurrency } from './retail'
import { isSupabaseConfigured, supabase } from './supabase'

const itemsOf = (order: AdvanceOrder) => (order.products.length
  ? order.products
  : [{ name: order.product_name, quantity: 1, base_price: order.total_amount, line_total: order.total_amount, unit: 'piece', unit_type: 'unit' }]
) as unknown as InvoiceItem[]

type ReceiptSource = Pick<AdvanceOrder, 'total_amount' | 'deposit_amount' | 'remaining_balance' | 'expected_delivery_date'>

/** Pay rows of an open advance receipt: bill total, advance paid, balance and due date. */
export function advanceReceiptRows(order: ReceiptSource, via = ''): PayRow[] {
  return [
    { label: 'Bill Total:', value: formatCurrency(Number(order.total_amount) || 0) },
    { label: 'Advance Paid:', value: formatCurrency(Number(order.deposit_amount) || 0), strong: true },
    ...(via ? [{ label: 'Advance Paid Via:', value: via }] : []),
    { label: 'Balance Due:', value: formatCurrency(Number(order.remaining_balance) || 0), strong: true, tone: 'bad' as const },
    ...(order.expected_delivery_date
      ? [{ label: 'Due Date:', value: new Date(`${order.expected_delivery_date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) }]
      : []),
  ]
}

export async function loadAdvanceInvoice(order: AdvanceOrder): Promise<InvoiceProps> {
  const done = order.status === 'completed'
  if (done && order.completed_order_id && isSupabaseConfigured) {
    const { data } = await supabase.from('orders').select('*').eq('id', order.completed_order_id).maybeSingle()
    if (data) return invoicePropsFromRow(data as Record<string, unknown>)
  }

  const { payments } = await getAdvanceOrderHistory(order.id)
  const deposit = payments.find((p) => p.payment_type === 'deposit')
  const via = deposit?.payment_method ? advanceMethodLabel(deposit.payment_method) : ''
  const payRows: PayRow[] = done
    ? [
        { label: 'Bill Total:', value: formatCurrency(order.total_amount) },
        { label: 'Total Paid:', value: formatCurrency(order.total_amount), strong: true },
        { label: 'Balance Due:', value: formatCurrency(0), strong: true, tone: 'good' },
      ]
    : advanceReceiptRows(order, via)

  return {
    title: done ? undefined : 'ADVANCE RECEIPT',
    payRows,
    invoiceNo: (done && order.invoice_number) || order.deposit_id,
    date: (done && order.completed_at) || order.created_at,
    customerName: order.customer_name,
    phone: order.phone,
    address: order.address,
    remarks: order.remarks || undefined,
    items: itemsOf(order),
    subtotal: order.total_amount,
    total: order.total_amount,
    status: 'completed',
    paymentMode: done ? (order.final_payment_method ? advanceMethodLabel(order.final_payment_method) : undefined) : via || undefined,
  }
}
