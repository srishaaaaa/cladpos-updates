/**
 * Number boxes that hold a plain 0 (delivery, amounts…) select it when clicked, so the next digit replaces it
 * instead of giving "01". One listener covers every number box in the app.
 */
export function selectZeroOnFocus(): void {
  document.addEventListener('focusin', (e) => {
    const el = e.target
    if (!(el instanceof HTMLInputElement) || el.type !== 'number' || el.value !== '0') return
    // after the click has placed the cursor
    window.setTimeout(() => { if (document.activeElement === el && el.value === '0') el.select() }, 0)
  })
}
