import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { getPrintPrefs, savePrintPrefs, usePrintStore, type PrintPrefs } from '../../lib/printSettings'

const option = (on: boolean) => on
  ? 'border-accent-dark bg-accent/5 text-black'
  : 'border-neutral-200 hover:border-neutral-300 text-neutral-600'

/** The one "Print Settings" popup for the whole app, plus the hidden page used for sheet printing. */
export function PrintSettingsHost() {
  const job = usePrintStore((s) => s.job)
  const close = usePrintStore((s) => s.close)
  const [prefs, setPrefs] = useState<PrintPrefs>(getPrintPrefs)
  const [sheet, setSheet] = useState<{ node: ReactNode; size: 'a4' | 'a5' } | null>(null)

  useEffect(() => { if (job) setPrefs(getPrintPrefs()) }, [job])

  useEffect(() => {
    if (!sheet) return
    let cancelled = false
    const done = () => {
      document.body.classList.remove('printing-isolated')
      window.removeEventListener('afterprint', done)
      setSheet(null)
    }
    document.body.classList.add('printing-isolated')
    const run = async () => {
      await document.fonts?.ready
      // pages that load their own details and the logo need a moment before printing
      await new Promise((r) => setTimeout(r, 600))
      const images = Array.from(document.querySelectorAll<HTMLImageElement>('#print-root img'))
      await Promise.all(images.map((img) => img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r })))
      if (cancelled) return
      window.addEventListener('afterprint', done)
      window.print()
    }
    void run()
    return () => {
      cancelled = true
      document.body.classList.remove('printing-isolated')
      window.removeEventListener('afterprint', done)
    }
  }, [sheet])

  const printNow = () => {
    if (!job) return
    savePrintPrefs(prefs)
    if (prefs.paper === 'thermal') job.thermal(prefs.size === '58' ? 58 : 80)
    else setSheet({ node: job.sheet(), size: prefs.size === 'a5' ? 'a5' : 'a4' })
    close()
  }

  const type = (paper: PrintPrefs['paper']) => setPrefs({
    paper,
    size: paper === 'thermal'
      ? (prefs.size === '58' ? '58' : '80')
      : (prefs.size === 'a5' ? 'a5' : 'a4'),
  })
  const sizes: Array<[PrintPrefs['size'], string]> = prefs.paper === 'thermal'
    ? [['58', '58 mm'], ['80', '80 mm']]
    : [['a4', 'A4 Sheet'], ['a5', 'A5 Sheet']]

  return createPortal(
    <>
      {job && (
        <div className="fixed inset-0 z-[10050] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs print:hidden" role="dialog" aria-modal="true" aria-label="Print settings">
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-accent/30 bg-gradient-to-br from-accent/15 via-white to-accent/25 px-5 py-4">
              <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-black">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-accent-light via-accent to-accent-dark text-black"><Printer className="h-4 w-4" /></span>
                Print Settings
              </h3>
              <button type="button" onClick={close} aria-label="Close" className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-black/10 bg-white text-black transition-colors hover:border-accent-dark hover:bg-accent-dark hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-6 p-6">
              <div>
                <span className="mb-3 block text-xs font-black uppercase tracking-wider text-black">Printer Type</span>
                <div className="grid grid-cols-2 gap-3">
                  {([['thermal', 'Thermal Roll'], ['a4', 'Sheet (A4/A5)']] as const).map(([id, label]) => (
                    <button key={id} type="button" onClick={() => type(id)} className={`flex cursor-pointer flex-col items-center rounded-xl border-2 p-3 transition-all ${option(prefs.paper === id)}`}>
                      <span className="text-sm font-bold">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="mb-3 block text-xs font-black uppercase tracking-wider text-black">Paper Size</span>
                <div className="grid grid-cols-2 gap-3">
                  {sizes.map(([id, label]) => (
                    <button key={id} type="button" onClick={() => setPrefs({ ...prefs, size: id })} className={`cursor-pointer rounded-lg border-2 py-2 text-xs font-bold transition-all ${option(prefs.size === id)}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 border-t border-neutral-200 bg-neutral-50 px-6 py-4">
              <button type="button" onClick={close} className="cursor-pointer rounded-xl px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-neutral-600 transition-colors hover:bg-neutral-200">Cancel</button>
              <button type="button" onClick={printNow} className="flex cursor-pointer items-center gap-2 rounded-xl bg-accent-dark px-6 py-2.5 text-xs font-black uppercase tracking-wider text-white shadow-md transition-all hover:bg-accent">
                <Printer className="h-4 w-4" /> Print Now
              </button>
            </div>
          </div>
        </div>
      )}
      {sheet && (
        <div id="print-root">
          <style>{`@media print { @page { size: ${sheet.size === 'a5' ? 'A5' : 'A4'} portrait; margin: 6mm; } ${sheet.size === 'a5' ? '/* A5 is the A4 page at 70% */ #print-root { zoom: 0.7; }' : ''} }`}</style>
          {sheet.node}
        </div>
      )}
    </>,
    document.body,
  )
}
