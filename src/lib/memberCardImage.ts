// The membership card as a picture, sent on WhatsApp together with the message.
// Phone: the share sheet sends the card with the message as its caption.
// Computer: the message carries a link to the card picture; the card is also copied so staff can press Ctrl+V to attach it.
import { fmtYmd, stateOf, type Member } from './membershipTypes'
import { waLink } from './membershipMessages'
import { uploadMemberCardImage } from './storage'

type CardMember = Pick<Member, 'memberNo' | 'name' | 'planName' | 'expiresAt' | 'off'>

const W = 1012
const H = 638

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** Draws the gold card (same look as on screen) and returns it as a PNG. */
export function memberCardBlob(m: CardMember, shop: string): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')!
  const ink = '#1C1406'

  roundRect(ctx, 0, 0, W, H, 44)
  ctx.save()
  ctx.clip()
  const g = ctx.createLinearGradient(0, 0, W, H)
  g.addColorStop(0, '#F3DFA2')
  g.addColorStop(0.55, '#C9A13B')
  g.addColorStop(1, '#7A5A14')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  const glow = ctx.createRadialGradient(W - 60, 40, 0, W - 60, 40, 320)
  glow.addColorStop(0, 'rgba(255,255,255,0.35)')
  glow.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)
  ctx.restore()

  const pad = 64
  ctx.fillStyle = ink
  ctx.textBaseline = 'alphabetic'
  ctx.letterSpacing = '6px'
  ctx.font = '800 30px Arial, Helvetica, sans-serif'
  ctx.fillText(shop.toUpperCase(), pad, 104)
  ctx.globalAlpha = 0.7
  ctx.letterSpacing = '8px'
  ctx.font = '700 22px Arial, Helvetica, sans-serif'
  ctx.fillText('MEMBERSHIP CARD', pad, 144)
  ctx.globalAlpha = 1

  // status pill
  const st = stateOf(m).toUpperCase()
  ctx.letterSpacing = '3px'
  ctx.font = '900 24px Arial, Helvetica, sans-serif'
  const pw = ctx.measureText(st).width + 48
  roundRect(ctx, W - pad - pw, 70, pw, 48, 24)
  ctx.fillStyle = st === 'ACTIVE' ? ink : 'rgba(0,0,0,0.2)'
  ctx.fill()
  ctx.fillStyle = st === 'ACTIVE' ? '#F3DFA2' : ink
  ctx.fillText(st, W - pad - pw + 24, 103)

  ctx.fillStyle = ink
  ctx.letterSpacing = '10px'
  ctx.font = '900 66px "Courier New", Courier, monospace'
  ctx.fillText(m.memberNo, pad, 330)
  ctx.letterSpacing = '0px'
  ctx.font = '800 48px Arial, Helvetica, sans-serif'
  ctx.fillText(m.name, pad, 412, W - pad * 2)

  ctx.letterSpacing = '3px'
  ctx.font = '900 28px Arial, Helvetica, sans-serif'
  ctx.fillText((m.planName || 'Member').toUpperCase(), pad, H - 70)
  ctx.letterSpacing = '0px'
  ctx.globalAlpha = 0.85
  ctx.font = '400 28px Arial, Helvetica, sans-serif'
  const valid = m.expiresAt ? `Valid until ${fmtYmd(m.expiresAt)}` : 'No expiry'
  ctx.textAlign = 'right'
  ctx.fillText(valid, W - pad, H - 70)
  ctx.textAlign = 'left'
  ctx.globalAlpha = 1

  return new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(new Error('Could not draw the card'))), 'image/png'))
}

const isPhone = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)

export type CardSendResult = 'shared' | 'chat' | 'chat-file' | 'cancelled' | 'blocked'

/** Sends the card picture with the message. 'chat' = the chat opened (card copied, paste it in). */
export async function sendCardOnWhatsApp(m: CardMember, shop: string, phone: string, text: string): Promise<CardSendResult> {
  const blob = await memberCardBlob(m, shop)
  const file = new File([blob], `${m.memberNo || 'membership'}-card.png`, { type: 'image/png' })
  // A link to the card picture goes in the message too, so the customer gets the card even when
  // WhatsApp opens on a computer (a chat link cannot carry a picture by itself).
  try {
    const url = await uploadMemberCardImage(blob, m.memberNo || '')
    text = `${text.trimEnd()}\n\n🪪 Your membership card: ${url}`
  } catch { /* upload failed: the picture is still shared, copied or downloaded below */ }

  if (isPhone() && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text })
      return 'shared'
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled'
      // fall through to the chat link
    }
  }

  let copied = false
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      copied = true
    }
  } catch { /* clipboard blocked: the card is downloaded instead */ }
  if (!copied) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const w = window.open(waLink(phone, text), '_blank')
  if (w) w.opener = null
  return w ? (copied ? 'chat' : 'chat-file') : 'blocked'
}

/** What to tell staff after sending. */
export const cardSendNote = (r: CardSendResult): string =>
  r === 'chat' ? 'Card copied: in the WhatsApp chat press Ctrl+V to attach it, then send.'
  : r === 'chat-file' ? 'Card downloaded: attach the downloaded card picture in the WhatsApp chat, then send.'
  : r === 'blocked' ? 'Allow pop-ups for this site so WhatsApp can open.'
  : ''
