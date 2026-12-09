import React, { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, Plus, Info, Check, Trash2, Settings2, Tag, FileText } from 'lucide-react'
import {
  type BarcodeSettings,
  type LabelSizeConfig,
  DEFAULT_LABEL_SIZES,
  getStoredCustomSizes,
  fetchRemoteCustomSizes,
  deleteStoredCustomSize,
  subscribeCustomSizes,
  saveStoredBarcodeSettings,
  printAlignmentTest,
  getAllLabelSizes,
} from '../../lib/barcode'
import { CreateCustomSizeModal } from './CreateCustomSizeModal'
import { useVisualViewportHeight } from '../../hooks/useVisualViewportHeight'
import { lockScroll, unlockScroll } from '../../lib/scrollLock'
import { BRAND_EN } from '../../lib/brand'

interface BarcodeSettingsDrawerProps {
  isOpen: boolean
  onClose: () => void
  settings: BarcodeSettings
  onUpdateSettings: (newSettings: BarcodeSettings) => void
}

export const BarcodeSettingsDrawer: React.FC<BarcodeSettingsDrawerProps> = ({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
}) => {
  const [customSizes, setCustomSizes] = useState<LabelSizeConfig[]>(getStoredCustomSizes())
  const [showCustomModal, setShowCustomModal] = useState(false)

  // Sync custom sizes from database and subscribe to updates
  useEffect(() => {
    fetchRemoteCustomSizes().then((sizes) => {
      setCustomSizes(sizes)
    })
    const unsubscribe = subscribeCustomSizes((updated) => {
      setCustomSizes(updated)
    })
    return unsubscribe
  }, [])

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  // Prevent background scrolling when open
  useEffect(() => {
    if (isOpen) {
      lockScroll()
    } else {
      unlockScroll()
    }
    return () => {
      unlockScroll()
    }
  }, [isOpen])

  const vvh = useVisualViewportHeight()
  const modalHeightVar = vvh ? ({ '--modal-vvh': `${vvh}px` } as React.CSSProperties) : undefined

  if (!isOpen) return null

  const handlePrinterChange = (type: 'label' | 'regular') => {
    const updated: BarcodeSettings = { ...settings, printerType: type }
    saveStoredBarcodeSettings(updated)
    onUpdateSettings(updated)
  }

  const handleSizeChange = (sizeId: string) => {
    const updated: BarcodeSettings = { ...settings, selectedSizeId: sizeId }
    saveStoredBarcodeSettings(updated)
    onUpdateSettings(updated)
  }

  const handleFieldToggle = (
    field: 'showSalePrice' | 'showCompanyName' | 'showItemName' | 'showDiscount'
  ) => {
    const updated: BarcodeSettings = { ...settings, [field]: !settings[field] }
    saveStoredBarcodeSettings(updated)
    onUpdateSettings(updated)
  }

  const handleCalibrationChange = (field: 'rowGapMm' | 'offsetXMm' | 'offsetYMm', value: string) => {
    const num = parseFloat(value)
    const updated: BarcodeSettings = {
      ...settings,
      [field]: Number.isFinite(num) ? (field === 'rowGapMm' ? Math.max(0, num) : num) : 0,
    }
    saveStoredBarcodeSettings(updated)
    onUpdateSettings(updated)
  }

  const handleDeleteCustomSize = (sizeId: string) => {
    deleteStoredCustomSize(sizeId)
    if (settings.selectedSizeId === sizeId) {
      handleSizeChange(DEFAULT_LABEL_SIZES[0].id)
    }
  }

  const allSizes = [...DEFAULT_LABEL_SIZES, ...customSizes]

  const overlayStyle: React.CSSProperties = {
    ...(modalHeightVar ?? {}),
    height: vvh ? `${vvh}px` : '100dvh',
  }

  const sectionTitle = (n: string, title: string, hint?: string) => (
    <div className="mb-2.5 flex items-center justify-between">
      <span className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em] text-black">
        <span className="flex h-5 w-5 items-center justify-center rounded-md bg-accent/15 text-[9px] text-accent-dark">{n}</span>
        {title}
      </span>
      {hint && <span className="text-[9px] font-bold uppercase tracking-wider text-black/35">{hint}</span>}
    </div>
  )

  const toggles: { key: 'showSalePrice' | 'showCompanyName' | 'showItemName' | 'showDiscount'; label: string; sub: string }[] = [
    { key: 'showCompanyName', label: 'Company Name', sub: BRAND_EN },
    { key: 'showItemName', label: 'Item Name', sub: 'Product title under the code' },
    { key: 'showSalePrice', label: 'Sale Price', sub: 'Price / Line 3 in ₹' },
    { key: 'showDiscount', label: 'Discount / MRP', sub: 'Show discount instead of price' },
  ]

  return (
    <>
      {createPortal(
        <div
          className="fixed inset-0 z-[9999] flex justify-end bg-black/40 backdrop-blur-xs animate-in fade-in duration-150 overflow-hidden"
          style={overlayStyle}
        >
          <div className="absolute inset-0" onClick={onClose} />
          <div
            className="relative z-10 w-full max-w-sm bg-white shadow-2xl flex flex-col border-l border-accent/30 animate-in slide-in-from-right duration-200"
            style={{ height: vvh ? `${vvh}px` : '100dvh' }}
          >
            {/* Header */}
            <div className="relative flex items-center justify-between overflow-hidden px-5 py-4 border-b border-accent/30 bg-gradient-to-br from-accent/15 via-white to-accent/20 shrink-0">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-accent-light via-accent to-accent-dark text-black shadow-md shadow-accent/20">
                  <Settings2 size={18} />
                </span>
                <div>
                  <p className="text-[9px] font-black uppercase tracking-[0.3em] text-accent-dark">Label Studio</p>
                  <h3 className="text-lg font-black leading-tight tracking-tight text-black">Barcode Settings</h3>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 rounded-xl border border-black/10 bg-white flex items-center justify-center text-black hover:bg-accent-dark hover:text-white transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-6 bg-accent/[0.04]">
              {/* Printer */}
              <div>
                {sectionTitle('1', 'Printer', 'Pick one')}
                <div className="grid grid-cols-2 gap-2.5">
                  {([
                    ['label', 'Label Printer', 'Thermal roll', Tag],
                    ['regular', 'Regular Printer', 'A4 sheet', FileText],
                  ] as const).map(([key, label, sub, Icon]) => {
                    const on = settings.printerType === key
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handlePrinterChange(key)}
                        className={`relative flex flex-col items-start gap-2 rounded-2xl border p-3 text-left transition-all cursor-pointer ${
                          on ? 'border-accent bg-accent/15 shadow-sm ring-2 ring-accent/25' : 'border-black/10 bg-white hover:border-accent/60'
                        }`}
                      >
                        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${on ? 'bg-accent-dark text-white' : 'bg-black/5 text-black/60'}`}>
                          <Icon size={15} />
                        </span>
                        <span>
                          <span className="block text-[11px] font-black text-black">{label}</span>
                          <span className="block text-[10px] font-semibold text-black/45">{sub}</span>
                        </span>
                        {on && (
                          <span className="absolute right-2.5 top-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent-dark text-white">
                            <Check size={10} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Size */}
              <div>
                {sectionTitle('2', 'Label Size', `${allSizes.length} sizes`)}
                <div className="space-y-1.5">
                  {allSizes.map((size) => {
                    const on = settings.selectedSizeId === size.id
                    return (
                      <div
                        key={size.id}
                        onClick={() => handleSizeChange(size.id)}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-all cursor-pointer ${
                          on ? 'border-accent bg-accent/15 shadow-sm' : 'border-black/10 bg-white hover:border-accent/60'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-accent-dark' : 'border-black/20'}`}>
                            {on && <span className="h-2 w-2 rounded-full bg-accent-dark" />}
                          </span>
                          <span className={`truncate text-[11px] ${on ? 'font-black text-black' : 'font-semibold text-black/75'}`}>{size.name}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded-md bg-black/5 px-1.5 py-0.5 font-mono text-[9px] font-bold text-black/55">
                            {size.widthMm}×{size.heightMm}
                          </span>
                          {size.isCustom && (
                            <>
                              <span className="rounded-md bg-accent/20 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-accent-dark">
                                Custom
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleDeleteCustomSize(size.id)
                                }}
                                className="p-1 rounded-md text-red-500 hover:bg-red-50 transition-colors cursor-pointer"
                                title={`Delete ${size.name}`}
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          )}
                        </span>
                      </div>
                    )
                  })}
                  <button
                    type="button"
                    onClick={() => setShowCustomModal(true)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-accent/70 bg-white py-2.5 text-[10px] font-black uppercase tracking-wider text-accent-dark hover:bg-accent/15 transition-colors cursor-pointer"
                  >
                    <Plus size={13} /> Create Custom Size <Info size={12} className="text-accent-dark/70" />
                  </button>
                </div>
              </div>

              {/* Roll printer alignment (fine-tune) */}
              {settings.printerType === 'label' && (
                <div>
                  {sectionTitle('3', 'Roll Alignment', 'Fine-tune')}
                  <div className="rounded-2xl border border-black/10 bg-white p-3">
                    <div className="grid grid-cols-3 gap-2">
                      {([
                        ['rowGapMm', 'Row gap (mm)'],
                        ['offsetXMm', 'Shift → (mm)'],
                        ['offsetYMm', 'Shift ↓ (mm)'],
                      ] as const).map(([field, label]) => (
                        <label key={field} className="text-[9px] font-black uppercase tracking-wider text-black">
                          {label}
                          <input
                            type="number"
                            step="0.1"
                            value={settings[field]}
                            onChange={(e) => handleCalibrationChange(field, e.target.value)}
                            className="mt-1.5 w-full bg-white border border-black/10 focus:border-accent focus:ring-2 focus:ring-accent/15 rounded-xl px-2.5 py-2 text-xs font-bold normal-case tracking-normal text-black focus:outline-none transition-colors"
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const size = getAllLabelSizes().find((x) => x.id === settings.selectedSizeId) || DEFAULT_LABEL_SIZES[0]
                        printAlignmentTest(size, settings)
                      }}
                      className="mt-3 flex w-full items-center justify-center rounded-xl border border-dashed border-accent/70 bg-white py-2.5 text-[10px] font-black uppercase tracking-wider text-accent-dark hover:bg-accent/15 transition-colors cursor-pointer"
                    >
                      Print alignment test (frame + mm ruler)
                    </button>
                    <p className="mt-2 text-[9px] text-black/45 font-semibold leading-snug">
                      Row gap = blank space between label rows on the roll (keep 0 if the printer driver feeds to the gap sensor). Use Shift to nudge content if it sits off-centre.
                    </p>
                  </div>
                </div>
              )}

              {/* Fields */}
              <div>
                {sectionTitle(settings.printerType === 'label' ? '4' : '3', 'Print On Label')}
                <div className="divide-y divide-black/5 overflow-hidden rounded-2xl border border-black/10 bg-white">
                  {toggles.map((t) => {
                    const on = settings[t.key]
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => handleFieldToggle(t.key)}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-accent/[0.04] transition-colors cursor-pointer"
                      >
                        <span className="min-w-0">
                          <span className="block text-[11px] font-black text-black">{t.label}</span>
                          <span className="block truncate text-[10px] font-semibold text-black/45">{t.sub}</span>
                        </span>
                        <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? 'bg-accent-dark' : 'bg-black/15'}`}>
                          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Drawer Footer */}
            <div
              className="p-3 sm:p-4 border-t border-black/10 bg-white shrink-0"
              style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
            >
              <button
                type="button"
                onClick={onClose}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-accent-dark via-accent to-accent-dark text-black font-black text-[11px] uppercase tracking-wider hover:brightness-110 transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-accent/30"
              >
                <Check size={14} /> Done
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showCustomModal && (
        <CreateCustomSizeModal
          isOpen={showCustomModal}
          onClose={() => setShowCustomModal(false)}
          onCreated={(newSize) => {
            setCustomSizes(getStoredCustomSizes())
            handleSizeChange(newSize.id)
          }}
        />
      )}
    </>
  )
}
