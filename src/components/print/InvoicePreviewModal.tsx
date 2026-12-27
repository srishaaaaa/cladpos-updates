import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Download, ExternalLink, Loader2, MessageCircle, Printer, X } from 'lucide-react'

type Props = {
  invoiceNo: string
  title?: string
  onClose: () => void
  onPrint: () => void
  /** public page of the bill, when it has one */
  fullPageHref?: string
  onDownload?: () => void
  /** send this bill / note to the customer on WhatsApp */
  onWhatsApp?: () => void
  /** extra bars under the header (return notes of a bill) */
  bars?: ReactNode
  loading?: boolean
  children?: ReactNode
}

/** The "Invoice Preview" popup used wherever a bill is looked at. */
export function InvoicePreviewModal({ invoiceNo, title = 'Invoice Preview', onClose, onPrint, fullPageHref, onDownload, onWhatsApp, bars, loading, children }: Props) {
  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-2 backdrop-blur-xs animate-in fade-in duration-150 sm:p-4 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`${title} ${invoiceNo}`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="flex h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-neutral-300 bg-white shadow-2xl sm:h-[88dvh]">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-accent/30 bg-gradient-to-br from-accent/15 via-white to-accent/25 px-4 py-3 text-black">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent-dark" />
            <h3 className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs font-black uppercase tracking-wider">
              <span>{title}</span>
              <span className="font-mono text-accent-dark">#{invoiceNo}</span>
            </h3>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={onPrint} disabled={loading} className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-accent-dark px-3 py-1.5 text-xs font-bold text-white transition hover:brightness-90 disabled:opacity-50">
              <Printer className="h-4 w-4" /><span>Print<span className="hidden sm:inline"> Invoice</span></span>
            </button>
            {onWhatsApp && (
              <button type="button" onClick={onWhatsApp} disabled={loading} className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#25D366] px-3 py-1.5 text-xs font-bold text-white transition hover:brightness-95 disabled:opacity-50">
                <MessageCircle className="h-4 w-4" /><span className="hidden sm:inline">WhatsApp</span>
              </button>
            )}
            {onDownload && (
              <button type="button" onClick={onDownload} className="flex cursor-pointer items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-xs font-bold text-black hover:bg-black/5">
                <span className="hidden sm:inline">Download</span><Download className="h-3.5 w-3.5" />
              </button>
            )}
            {fullPageHref && (
              <a href={fullPageHref} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-xs font-bold text-black hover:bg-black/5">
                <span className="hidden sm:inline">Full Page</span><ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <button type="button" onClick={onClose} aria-label="Close invoice preview" className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-black/10 bg-white text-black transition-colors hover:border-accent-dark hover:bg-accent-dark hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        {bars}
        <div className="flex w-full flex-1 flex-col items-center overflow-y-auto bg-[#FCFBF7] p-3 sm:p-6">
          {loading ? (
            <div className="flex min-h-[300px] flex-col items-center justify-center gap-3">
              <Loader2 className="h-8 w-8 animate-spin text-accent-dark" />
              <span className="text-xs font-bold uppercase tracking-wider text-gray-700">Loading Invoice Details...</span>
            </div>
          ) : (
            <div className="flex w-full justify-center py-2"><div className="w-full">{children}</div></div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
