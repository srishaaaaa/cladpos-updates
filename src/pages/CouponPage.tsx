import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { AtSign, Check, Copy, Download, Loader2, MapPin, Phone } from 'lucide-react'
import { buildCouponPdf, couponPdfFileName } from '../lib/couponPdf'
import { BRAND_ADDRESS, BRAND_EN, BRAND_INSTAGRAM, BRAND_LOGO, BRAND_PRIMARY_PHONE_DISPLAY } from '../lib/brand'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { useShopPrefsStore } from '../store/shopPrefs'

export type CouponCardData = {
  code: string;
  percentage: number;
  minOrder: number;
  expiry: string | null; // YYYY-MM-DD
  personal: boolean;
  status: "valid" | "expired" | "inactive" | "used_up";
};

type Shop = { name: string; phone: string; address: string; instagram: string };

const fmtDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

const STATUS_TEXT: Record<Exclude<CouponCardData["status"], "valid">, string> = {
  expired: "This privilege has expired.",
  inactive: "This privilege is no longer active.",
  used_up: "This privilege has reached its usage limit.",
};

// Gold foil used for text and hairlines.
const FOIL = "bg-gradient-to-b from-accent-light via-accent to-accent-dark bg-clip-text text-transparent";
const PAGE_BG =
  "bg-[radial-gradient(ellipse_at_top,#2A2214_0%,#0B0A08_45%,#050505_100%)]";

// Engraved rosette (guilloche) pattern for the card face. Used as a mask so it takes the shop's accent colour.
const GUILLOCHE = (() => {
  const rings = [7, 12, 17, 22, 27].map((r) => `<circle cx='30' cy='30' r='${r}'/>`).join("");
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='60' height='60' fill='none' stroke='black' stroke-width='0.6'>${rings}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
})();

/** Loads the logo and shrinks it to a small JPEG so the PDF stays light. */
async function logoDataUrl(): Promise<string | null> {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous"; // an uploaded logo comes from storage
    img.src = BRAND_LOGO;
    await img.decode();
    const size = 320;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#000000"; // the logo sits on black
    ctx.fillRect(0, 0, size, size);
    const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    return canvas.toDataURL("image/jpeg", 0.9);
  } catch {
    return null;
  }
}

async function downloadPdf(shop: Shop, c: CouponCardData, customerName: string) {
  const [{ jsPDF }, logo] = await Promise.all([import("jspdf"), logoDataUrl()]);
  buildCouponPdf(jsPDF, shop, c, customerName, logo).save(couponPdfFileName(shop, c));
}

/** Small gold diamond ornament flanked by hairlines. */
function Ornament({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`} aria-hidden>
      <span className="h-px flex-1 bg-gradient-to-r from-transparent to-accent/70" />
      <span className="h-1.5 w-1.5 rotate-45 bg-accent" />
      <span className="h-px flex-1 bg-gradient-to-l from-transparent to-accent/70" />
    </div>
  );
}

/** Gold L-shaped corner flourishes inside the card frame. */
function Corners() {
  const base = "pointer-events-none absolute h-5 w-5 border-accent";
  return (
    <>
      <span className={`${base} left-3 top-3 border-l border-t`} />
      <span className={`${base} right-3 top-3 border-r border-t`} />
      <span className={`${base} bottom-3 left-3 border-b border-l`} />
      <span className={`${base} bottom-3 right-3 border-b border-r`} />
    </>
  );
}

function CouponView({ shop, coupon, customerName }: { shop: Shop; coupon: CouponCardData | null; customerName: string }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!coupon) {
    return (
      <main className={`flex min-h-[100dvh] w-full items-center justify-center p-6 ${PAGE_BG}`}>
        <div className="rounded-[1.6rem] bg-gradient-to-br from-accent-light via-accent-dark to-[#5C4712] p-px shadow-2xl">
          <div className="relative max-w-sm rounded-[1.55rem] bg-[#0B0B0B] px-8 py-10 text-center">
            <Corners />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={BRAND_LOGO} alt={`${shop.name} logo`} className="mx-auto mb-5 h-20 w-20 rounded-full bg-black object-cover ring-1 ring-accent ring-offset-4 ring-offset-[#0B0B0B]" />
            <h1 className={`font-serif text-2xl font-bold ${FOIL}`}>Privilege not found</h1>
            <Ornament className="mx-auto my-4 w-32" />
            <p className="text-sm leading-relaxed text-[#B9B2A3]">Please check the link, or ask {shop.name} to send it again.</p>
          </div>
        </div>
      </main>
    );
  }

  const valid = coupon.status === "valid";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(coupon.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* ignore */
    }
  };

  const download = async () => {
    setBusy(true);
    setError("");
    try {
      await downloadPdf(shop, coupon, customerName);
    } catch {
      setError("Could not create the PDF. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const details = [
    { k: "Valid Till", v: coupon.expiry ? fmtDate(coupon.expiry) : "No expiry" },
    { k: "Minimum Bill", v: coupon.minOrder > 0 ? `₹${inr(coupon.minOrder)}` : "None" },
    { k: "Redeem At", v: "Billing counter" },
  ];

  return (
    // One screen, no scrolling: landscape card on desktop, portrait card on phones.
    <main className={`relative flex min-h-[100dvh] w-full items-center justify-center overflow-hidden p-3 sm:p-6 ${PAGE_BG}`}>
      {/* soft gold glow behind the card */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[420px] w-[680px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/10 blur-[120px]" />

      {/* Foil edge */}
      <div className="relative w-full max-w-[380px] rounded-[1.6rem] bg-gradient-to-br from-accent-light via-accent-dark to-[#5C4712] p-px shadow-[0_40px_100px_-30px_rgb(var(--accent-rgb)/0.45)] md:max-w-[880px]">
        <div className="relative flex flex-col overflow-hidden rounded-[1.55rem] bg-[#0B0B0B] md:flex-row">
          {/* engraved rosette pattern, soft vignette and a slow foil sheen */}
          <div className="pointer-events-none absolute inset-0 bg-accent opacity-[0.09]" style={{ WebkitMaskImage: GUILLOCHE, maskImage: GUILLOCHE }} />
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_35%,rgba(0,0,0,0.55)_100%)]" />
          <div className="coupon-sheen pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-accent-light/[0.09] to-transparent" />
          {/* second hairline frame */}
          <div className="pointer-events-none absolute inset-[7px] rounded-[1.2rem] border border-accent/25" />
          <Corners />

          {/* ── Stub ── */}
          <div className="relative flex shrink-0 flex-col items-center justify-center px-6 pb-7 pt-8 text-center md:w-[34%] md:py-10">
            <p className="text-[9px] font-semibold uppercase tracking-[0.5em] text-accent/80">Privilege Card</p>
            <Ornament className="mt-2 w-24" />
            <div className="relative mt-4 md:mt-5">
              <div className="absolute -inset-2 rounded-full border border-accent/35" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={BRAND_LOGO}
                alt={`${shop.name} logo`}
                className="relative h-[clamp(4rem,12dvh,6rem)] w-[clamp(4rem,12dvh,6rem)] rounded-full bg-black object-cover ring-1 ring-accent md:h-28 md:w-28"
              />
            </div>
            <h1 className={`mt-4 font-serif text-xl font-bold leading-tight tracking-wide md:mt-5 md:text-2xl ${FOIL}`}>{shop.name}</h1>
            <Ornament className="mt-3 w-36" />
            {customerName ? (
              <p className="mt-3 font-serif text-sm italic text-[#E9DDBF]">
                Reserved for <span className="not-italic font-semibold text-accent-light">{customerName}</span>
              </p>
            ) : (
              <p className="mt-3 font-serif text-sm italic text-[#E9DDBF]">With our compliments</p>
            )}
          </div>

          {/* ── Perforation: horizontal on phones, vertical on desktop ── */}
          <div className="relative h-6 shrink-0 md:h-auto md:w-6">
            <span className="absolute -left-3 top-0 h-6 w-6 rounded-full bg-[#080706] shadow-[inset_0_0_0_1px_rgb(var(--accent-rgb)/0.6)] md:-top-3 md:left-0" />
            <span className="absolute -right-3 top-0 h-6 w-6 rounded-full bg-[#080706] shadow-[inset_0_0_0_1px_rgb(var(--accent-rgb)/0.6)] md:-bottom-3 md:left-0 md:right-auto md:top-auto" />
            <span className="absolute left-5 right-5 top-1/2 border-t border-dashed border-accent/50 md:bottom-5 md:left-1/2 md:right-auto md:top-5 md:border-l md:border-t-0" />
          </div>

          {/* ── Offer ── */}
          <div className="relative flex min-w-0 flex-1 flex-col px-6 pb-6 pt-5 text-center md:px-9 md:py-9 md:text-left">
            <p className="text-[9px] font-semibold uppercase tracking-[0.5em] text-accent/80">
              {coupon.personal ? "A Personal Privilege" : "An Exclusive Privilege"}
            </p>

            <div className="mt-2 flex items-end justify-center gap-3 md:justify-start">
              <span className={`font-serif text-[clamp(3.6rem,12dvh,5.5rem)] font-bold leading-[1.08] drop-shadow-[0_2px_10px_rgb(var(--accent-rgb)/0.35)] ${FOIL}`}>
                {coupon.percentage}%
              </span>
              <span className="pb-3 font-serif text-xl font-semibold uppercase tracking-[0.35em] text-[#F3EAD3] md:text-2xl">Off</span>
            </div>
            <p className="mt-2 font-serif text-[15px] italic text-[#B9B2A3]">
              {coupon.minOrder > 0 ? `on your purchase of ₹${inr(coupon.minOrder)} and above` : "on your next purchase with us"}
            </p>

            {/* Code */}
            <button
              type="button"
              onClick={copy}
              className="group mt-5 flex w-full items-center justify-between gap-3 rounded-xl border border-accent/55 bg-gradient-to-r from-[#17130B] via-[#0F0D09] to-[#17130B] px-4 py-3 text-left transition-colors hover:border-accent"
            >
              <span className="min-w-0">
                <span className="block text-[8.5px] font-semibold uppercase tracking-[0.4em] text-accent-dark">Privilege Code</span>
                <span className="mt-0.5 block break-all font-mono text-[17px] font-bold leading-tight tracking-[0.18em] text-accent-light sm:text-[22px] sm:tracking-[0.28em]">{coupon.code}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-accent/60 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-accent-light transition-colors group-hover:bg-accent group-hover:text-black">
                {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : "Copy"}
              </span>
            </button>

            {/* Details */}
            <div className="mt-4 grid grid-cols-3 divide-x divide-accent/20 rounded-xl border border-accent/20 py-2.5">
              {details.map((d) => (
                <div key={d.k} className="px-2 text-center">
                  <p className="text-[8px] font-semibold uppercase tracking-[0.3em] text-accent-dark">{d.k}</p>
                  <p className="mt-1 text-[12px] font-semibold text-[#F3EAD3]">{d.v}</p>
                </div>
              ))}
            </div>

            {!valid && (
              <p className="mt-3 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-center text-xs font-semibold text-accent-light">
                {STATUS_TEXT[coupon.status as Exclude<CouponCardData["status"], "valid">]}
              </p>
            )}

            <p className="mt-3 text-[11px] leading-relaxed text-[#8E8778]">
              Present this code at the billing counter.{" "}
              {coupon.personal ? "Valid only for the mobile number it was sent to." : "Cannot be combined with other offers."}
            </p>

            <button
              type="button"
              onClick={download}
              disabled={busy || !valid}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-dark via-accent-light to-accent-dark py-3 text-[11px] font-bold uppercase tracking-[0.3em] text-black shadow-[0_10px_30px_-10px_rgb(var(--accent-rgb)/0.6)] transition-all hover:brightness-110 active:scale-[0.99] disabled:opacity-50 md:mt-auto"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
              {busy ? "Preparing…" : "Download Privilege"}
            </button>
            {error && <p className="mt-1.5 text-center text-xs font-semibold text-red-400">{error}</p>}

            {/* Contact */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-accent/15 pt-3 text-[10.5px] text-[#8E8778] md:justify-start">
              {shop.address && (
                <span className="flex items-center gap-1.5"><MapPin size={11} className="shrink-0 text-accent" /> {shop.address}</span>
              )}
              {shop.phone && (
                <span className="flex items-center gap-1.5"><Phone size={11} className="shrink-0 text-accent" /> {shop.phone}</span>
              )}
              {shop.instagram && (
                <span className="flex items-center gap-1.5"><AtSign size={11} className="shrink-0 text-accent" /> {shop.instagram}</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

type Loaded = { done: boolean; coupon: CouponCardData | null }

/** Public page behind the link in the coupon WhatsApp message: /coupon/<code>?n=<name> */
export default function CouponPage() {
  const { code = '' } = useParams()
  const [params] = useSearchParams()
  const [{ done, coupon }, setState] = useState<Loaded>({ done: false, coupon: null })
  // re-render when the uploaded logo arrives
  useShopPrefsStore((s) => s.prefs.logoUrl)

  useEffect(() => {
    let live = true
    const load = async (): Promise<CouponCardData | null> => {
      const clean = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '')
      if (!clean || !isSupabaseConfigured) return null
      const { data } = await supabase.from('coupons').select('*').ilike('code', clean.replace(/_/g, '\\_')).limit(1)
      const c = data?.[0]
      if (!c) return null
      const expiry = c.expiry_date ? String(c.expiry_date).slice(0, 10) : null
      const expired = expiry ? new Date(`${expiry}T23:59:59`) < new Date() : false
      const exhausted = !!c.usage_limit && Number(c.usage_count || 0) >= Number(c.usage_limit)
      return {
        code: String(c.code).toUpperCase(),
        percentage: Number(c.percentage) || 0,
        minOrder: Number(c.min_order_value) || 0,
        expiry,
        personal: !!c.sent_only,
        status: !c.is_active ? 'inactive' : expired ? 'expired' : exhausted ? 'used_up' : 'valid',
      }
    }
    void load()
      .catch(() => null)
      .then((found) => { if (live) setState({ done: true, coupon: found }) })
    return () => { live = false }
  }, [code])

  // keep this page out of search results
  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex'
    document.head.appendChild(meta)
    return () => meta.remove()
  }, [])

  if (!done) {
    return (
      <main className={`flex min-h-[100dvh] w-full items-center justify-center ${PAGE_BG}`}>
        <Loader2 size={28} className="animate-spin text-accent" aria-label="Loading" />
      </main>
    )
  }

  const shop = { name: BRAND_EN, phone: BRAND_PRIMARY_PHONE_DISPLAY, address: BRAND_ADDRESS, instagram: BRAND_INSTAGRAM }
  const customerName = (params.get('n') || '').replace(/[<>]/g, '').slice(0, 40)
  // the app shell does not scroll, so this page scrolls itself on short screens
  return (
    <div className="h-full overflow-y-auto">
      <CouponView shop={shop} coupon={coupon} customerName={customerName} />
    </div>
  )
}
