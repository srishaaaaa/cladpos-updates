/** GST figures and wording shared by the invoice screen, the thermal receipt and the PDF. */

const r2 = (n: number) => Math.round(n * 100) / 100

export interface GstBreakup {
  gst: number
  rate: number
  taxable: number
  cgst: number
  sgst: number
  mode: 'added' | 'included'
  totalLabel: string
}

/**
 * @param goods    price of the goods after every discount
 * @param added    GST added on top of the price (exclusive bills)
 * @param inclRate rate of the GST already inside the price (inclusive bills)
 */
export const gstBreakup = (goods: number, added: number, inclRate = 0): GstBreakup | null => {
  const base = Math.max(0, goods)
  const included = added <= 0 && inclRate > 0 ? r2((base * inclRate) / (100 + inclRate)) : 0
  const gst = r2(added > 0 ? added : included)
  if (gst <= 0) return null
  const rate = added > 0 ? (base > 0 ? r2((added / base) * 100) : 0) : inclRate
  const cgst = r2(gst / 2)
  return {
    gst,
    rate,
    taxable: r2(added > 0 ? base : base - included),
    cgst,
    sgst: r2(gst - cgst),
    mode: added > 0 ? 'added' : 'included',
    totalLabel: added > 0 ? 'TOTAL (GST added)' : 'TOTAL (incl. GST)',
  }
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

const words = (n: number): string => {
  if (n < 20) return ONES[n]
  if (n < 100) return `${TENS[Math.floor(n / 10)]} ${ONES[n % 10]}`.trim()
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} Hundred ${words(n % 100)}`.trim()
  if (n < 100000) return `${words(Math.floor(n / 1000))} Thousand ${words(n % 1000)}`.trim()
  if (n < 10000000) return `${words(Math.floor(n / 100000))} Lakh ${words(n % 100000)}`.trim()
  return `${words(Math.floor(n / 10000000))} Crore ${words(n % 10000000)}`.trim()
}

export const amountInWords = (amount: number): string => {
  const paise = Math.round(Math.abs(amount) * 100)
  const rupees = Math.floor(paise / 100)
  const rest = paise % 100
  if (!paise) return 'Zero Rupees Only'
  const main = rupees ? `${words(rupees)} Rupees` : ''
  const tail = rest ? `${main ? ' and ' : ''}${words(rest)} Paise` : ''
  return `${main}${tail} Only`
}

export const invoiceTerms = (shop: string) => [
  `Thank you for choosing ${shop}.`,
  'Please carry this receipt when collecting your order.',
]
