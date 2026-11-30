'use client';

/**
 * /checkout — 2-column checkout for the 5-Day Postpartum Recovery
 * Challenge funnel. Self-contained (no navbar, inline palette), routes
 * success → /thank-you. Reuses the production-tested Razorpay endpoints
 * (/api/razorpay/create-order + /api/razorpay/webhook) and the
 * tgotest2025 coupon (100% off via HMAC-signed free-order token).
 */

import Link from 'next/link';
import Script from 'next/script';
import { useRouter } from 'next/navigation';
import { LazyMotion, domAnimation, m, type Variants } from 'framer-motion';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isValidPhoneNumber } from 'libphonenumber-js';
import {
  ShieldCheck,
  Lock,
  CheckCircle,
  Check,
  Tag,
  ArrowLeft,
  ArrowRight,
  CaretDown,
  X,
  CreditCard,
  Lightning,
  Clock,
  Sparkle,
  Heart,
} from '@phosphor-icons/react/dist/ssr';
import PaymentLogos from '@/components/PaymentLogos';
import { CHECKOUT_CONFIG } from '@/lib/checkout-config';
import type { CouponResult, CouponSuccess } from '@/lib/coupons';
import { readUtmCookie, readUtmFromUrl, writeUtmCookie } from '@/lib/utm';
import { writeMam } from '@/lib/mam';
import { trackGa4EventOnce } from '@/lib/ga4';
import {
  BUMP_PRICES,
  THANK_YOU_PATHS,
  bumpsTotalRupees,
  getOrderType,
  parseOrderType,
  type BumpSelection,
  type OrderType,
} from '@/lib/order-bumps';

// ── Palette (isolated) ───────────────────────────────────────────────────────
const C = {
  brand: '#F24C69',
  deep: '#C73A57',
  bright: '#FF6E88',
  blush: '#FCE4EA',
  cream: '#FFF7F9',
  ink: '#1F1014',
  inkSoft: '#4B2A33',
  inkMuted: '#8C6B74',
  line: '#F2D6DD',
  whisper: '#FDF3F5',
  black: '#0A0A0A',
};

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const fadeUp: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: EASE } },
};
const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06 } },
};

const VALUE_TOTAL = 10000;

// ── Razorpay types ───────────────────────────────────────────────────────────
interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: RazorpayResponse) => void;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
  modal?: { ondismiss?: () => void };
}

interface RazorpayInstance {
  open: () => void;
}

declare global {
  interface Window {
    Razorpay: new (options: RazorpayOptions) => RazorpayInstance;
  }
}

// ── Country data ─────────────────────────────────────────────────────────────
interface Country {
  code: string;
  name: string;
  dial: string;
  flag: string;
}
const COUNTRIES: Country[] = [
  { code: 'IN', name: 'India', dial: '+91', flag: '🇮🇳' },
  { code: 'US', name: 'United States', dial: '+1', flag: '🇺🇸' },
  { code: 'GB', name: 'United Kingdom', dial: '+44', flag: '🇬🇧' },
  { code: 'AU', name: 'Australia', dial: '+61', flag: '🇦🇺' },
  { code: 'CA', name: 'Canada', dial: '+1', flag: '🇨🇦' },
  { code: 'SG', name: 'Singapore', dial: '+65', flag: '🇸🇬' },
  { code: 'AE', name: 'UAE', dial: '+971', flag: '🇦🇪' },
  { code: 'NZ', name: 'New Zealand', dial: '+64', flag: '🇳🇿' },
  { code: 'DE', name: 'Germany', dial: '+49', flag: '🇩🇪' },
  { code: 'FR', name: 'France', dial: '+33', flag: '🇫🇷' },
  { code: 'NL', name: 'Netherlands', dial: '+31', flag: '🇳🇱' },
  { code: 'ZA', name: 'South Africa', dial: '+27', flag: '🇿🇦' },
  { code: 'MY', name: 'Malaysia', dial: '+60', flag: '🇲🇾' },
  { code: 'JP', name: 'Japan', dial: '+81', flag: '🇯🇵' },
  { code: 'PH', name: 'Philippines', dial: '+63', flag: '🇵🇭' },
  { code: 'BD', name: 'Bangladesh', dial: '+880', flag: '🇧🇩' },
  { code: 'PK', name: 'Pakistan', dial: '+92', flag: '🇵🇰' },
  { code: 'LK', name: 'Sri Lanka', dial: '+94', flag: '🇱🇰' },
  { code: 'NP', name: 'Nepal', dial: '+977', flag: '🇳🇵' },
];

// ── Validation ───────────────────────────────────────────────────────────────
const NAME_RE = /^[a-zA-Z\s\-'.]{2,}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Occupation = '' | 'Working Professional' | 'Homemaker';

interface FormFields {
  firstName: string;
  lastName: string;
  email: string;
  city: string;
  phone: string;
  occupation: Occupation;
}
interface FormErrors {
  firstName?: string;
  lastName?: string;
  email?: string;
  city?: string;
  phone?: string;
  occupation?: string;
}

function validateFields(fields: FormFields, countryCode: string): FormErrors {
  const errors: FormErrors = {};
  if (!fields.firstName.trim()) errors.firstName = 'First name is required.';
  else if (!NAME_RE.test(fields.firstName.trim()))
    errors.firstName = 'Letters, spaces, and hyphens only.';
  if (!fields.lastName.trim()) errors.lastName = 'Last name is required.';
  else if (!NAME_RE.test(fields.lastName.trim()))
    errors.lastName = 'Letters, spaces, and hyphens only.';
  if (!fields.email.trim()) errors.email = 'Email address is required.';
  else if (!EMAIL_RE.test(fields.email.trim())) errors.email = 'Enter a valid email address.';
  if (!fields.city.trim()) errors.city = 'City is required.';
  else if (fields.city.trim().length < 2) errors.city = 'Enter your city name.';
  if (!fields.phone.trim()) {
    errors.phone = 'Phone number is required.';
  } else {
    const country = COUNTRIES.find((c) => c.code === countryCode);
    if (country) {
      try {
        const fullNumber = `${country.dial}${fields.phone.trim()}`;
        const valid = isValidPhoneNumber(
          fullNumber,
          countryCode as Parameters<typeof isValidPhoneNumber>[1],
        );
        if (!valid) errors.phone = `Invalid number for ${country.name}.`;
      } catch {
        errors.phone = 'Enter a valid phone number.';
      }
    }
  }
  if (!fields.occupation) errors.occupation = 'Please select an option.';
  return errors;
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function NewCheckoutPage() {
  return (
    <LazyMotion features={domAnimation}>
    <main style={{ background: C.cream, color: C.ink }} className="min-h-screen overflow-x-clip font-body">
      {/* Razorpay checkout script — loaded here (only page that opens the modal)
          rather than site-wide, so the landing page isn't burdened with the
          Razorpay SDK's chunk cascade. afterInteractive guarantees the modal
          is ready well before the user completes the form. */}
      <Script
        src="https://checkout.razorpay.com/v1/checkout.js"
        strategy="afterInteractive"
      />
      <MinimalHeader />
      <CheckoutBody />
      {/* Global footer renders from app/layout.tsx */}
    </main>
    </LazyMotion>
  );
}

// ── Header — pink-gradient backdrop, brand mark on left, Back on right ──────
function MinimalHeader() {
  return (
    <header
      className="relative"
      style={{
        background: `linear-gradient(180deg, ${C.whisper} 0%, ${C.blush} 100%)`,
        borderBottom: `1px solid ${C.line}`,
      }}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-5 sm:py-4 md:px-8">
        {/* Brand mark — heart-in-pink-tile + BODYWORX wordmark */}
        <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
          <span
            aria-hidden="true"
            className="grid h-10 w-10 place-items-center rounded-xl text-white shadow-sm sm:h-11 sm:w-11"
            style={{
              background: `linear-gradient(160deg, ${C.brand}, ${C.deep})`,
              boxShadow: '0 8px 20px -8px rgba(199,58,87,0.45)',
            }}
          >
            <Heart weight="fill" className="h-5 w-5 sm:h-5.5 sm:w-5.5" />
          </span>
          <span
            className="font-heading text-[18px] font-extrabold tracking-[0.06em] sm:text-[20px]"
            style={{ color: C.ink }}
          >
            BODYWORX
          </span>
        </div>

        {/* Back link — right side */}
        <Link
          href="/"
          className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-semibold transition-colors hover:opacity-70 sm:text-[14px]"
          style={{ color: C.ink }}
        >
          <ArrowLeft weight="bold" className="h-4 w-4" />
          Back
        </Link>
      </div>
    </header>
  );
}

// ── Body — 2-col layout: form left, sticky summary right ─────────────────────
function CheckoutBody() {
  return (
    <section className="py-8 md:py-14">
      <div className="mx-auto max-w-6xl px-4 sm:px-5 md:px-8">
        {/* Heading */}
        <m.div
          variants={stagger}
          initial="hidden"
          animate="show"
          className="mb-8 text-center sm:mb-10 md:mb-12"
        >
          <m.span
            variants={fadeUp}
            className="inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] sm:gap-2 sm:px-3.5 sm:text-[11px] sm:tracking-[0.18em]"
            style={{ background: C.blush, color: C.deep }}
          >
            <Sparkle weight="fill" className="h-3 w-3 shrink-0" />
            <span className="truncate sm:overflow-visible sm:whitespace-normal">5-Day Postpartum Recovery Challenge</span>
          </m.span>
          <m.h1
            variants={fadeUp}
            className="mt-4 font-heading text-[22px] font-extrabold leading-tight sm:text-[28px] md:text-[36px]"
            style={{ color: C.ink }}
          >
            Add Your Payment Details.
          </m.h1>
          <m.p
            variants={fadeUp}
            className="mt-2 text-[13.5px] sm:text-[14.5px]"
            style={{ color: C.inkMuted }}
          >
            One step away from your live recovery reset.
          </m.p>
        </m.div>

        {/* 2-column grid */}
        <CheckoutGrid />
      </div>
    </section>
  );
}

function CheckoutGrid() {
  const router = useRouter();

  const [fields, setFields] = useState<FormFields>({
    firstName: '',
    lastName: '',
    email: '',
    city: '',
    phone: '',
    occupation: '',
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [touched, setTouched] = useState<Record<keyof FormFields, boolean>>({
    firstName: false,
    lastName: false,
    email: false,
    city: false,
    phone: false,
    occupation: false,
  });
  const [countryCode, setCountryCode] = useState('IN');
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Coupon state
  const [couponInput, setCouponInput] = useState('');
  const [couponOpen, setCouponOpen] = useState(false);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [appliedCoupon, setAppliedCoupon] = useState<CouponSuccess | null>(null);

  // Order bumps (₹500 recordings / ₹1,500 private call). Display-only maths
  // here — create-order recomputes the charged amount server-side.
  const [bumps, setBumps] = useState<BumpSelection>({ recording: false, call: false });
  const bumpsRupees = bumpsTotalRupees(bumps);

  // A 100%-off coupon covers the whole order (add-ons included).
  const isFreeCoupon = !!appliedCoupon && appliedCoupon.finalAmountRupeesNumeric === 0;
  const baseRupees = appliedCoupon
    ? appliedCoupon.finalAmountRupeesNumeric
    : CHECKOUT_CONFIG.amountRupeesNumeric;
  const finalRupees = isFreeCoupon ? 0 : baseRupees + bumpsRupees;

  useEffect(() => {
    const urlUtm = readUtmFromUrl(window.location.search);
    writeUtmCookie(urlUtm);
  }, []);

  // Form-fill Manual Advanced Matching capture.
  // Debounced 500ms after the last keystroke — when the entire form is
  // validly filled, hash identifiers and persist to the bw_mam cookie. This
  // is what lifts PageView EMQ across the user's future visits: even if
  // they bail without paying, the 30-day cookie means any return visit
  // (landing, /checkout, any page) fires PageView with the full hashed
  // user_data block. The post-conversion writeMam calls in
  // handlePaymentSuccess / handleFreeOrderSuccess remain as a defence in
  // depth in case the 500ms window never elapsed (e.g. ultra-fast submit).
  useEffect(() => {
    const validationErrors = validateFields(fields, countryCode);
    if (Object.keys(validationErrors).length > 0) return;

    const timer = setTimeout(() => {
      const selectedCountry = COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];
      writeMam({
        email: fields.email.trim(),
        phone: `${selectedCountry.dial}${fields.phone.trim()}`,
        firstName: fields.firstName.trim(),
        lastName: fields.lastName.trim(),
        city: fields.city.trim(),
        country: countryCode,
      });
    }, 500);

    return () => clearTimeout(timer);
  }, [fields, countryCode]);

  // Desktop sticky order summary. If the card fits in the viewport it pins
  // 24px from the top; if it's taller (bumps added, short laptop screens) it
  // pins by its bottom edge instead, so the Total is always visible while
  // the buyer scrolls the form. `top` is ignored below lg (not sticky there).
  const summaryRef = useRef<HTMLElement>(null);
  const [summaryTop, setSummaryTop] = useState(24);
  useEffect(() => {
    const el = summaryRef.current;
    if (!el) return;
    const GAP = 24;
    const update = () => setSummaryTop(Math.min(GAP, window.innerHeight - el.offsetHeight - GAP));
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);

  function toggleBump(key: keyof BumpSelection) {
    setBumps((s) => ({ ...s, [key]: !s[key] }));
  }

  // Mobile bump bar visibility — visible from first paint (initial state
  // false = "not in view"), hidden only while the bump cards are on screen.
  const bumpsRef = useRef<HTMLDivElement>(null);
  const [bumpsInView, setBumpsInView] = useState(false);
  useEffect(() => {
    const el = bumpsRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setBumpsInView(entry.isIntersecting), {
      threshold: 0,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  }, []);

  function handleChange(field: keyof FormFields, value: string) {
    setFields((f) => ({ ...f, [field]: value }));
    if (touched[field]) {
      const updated = { ...fields, [field]: value };
      const newErrors = validateFields(updated, countryCode);
      setErrors((e) => ({ ...e, [field]: newErrors[field] }));
    }
  }
  function handleBlur(field: keyof FormFields) {
    setTouched((t) => ({ ...t, [field]: true }));
    const newErrors = validateFields(fields, countryCode);
    setErrors((e) => ({ ...e, [field]: newErrors[field] }));
  }

  async function handleApplyCoupon() {
    const code = couponInput.trim();
    if (!code) {
      setCouponError('Enter a coupon code.');
      return;
    }
    setCouponLoading(true);
    setCouponError(null);
    try {
      const res = await fetch('/api/razorpay/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ couponCode: code }),
      });
      if (!res.ok) throw new Error('Could not validate coupon.');
      const json: { coupon?: CouponResult } = await res.json();
      const coupon = json.coupon;
      if (coupon && coupon.ok) {
        setAppliedCoupon(coupon);
        setCouponError(null);
      } else {
        setAppliedCoupon(null);
        setCouponError(coupon && 'error' in coupon ? coupon.error : 'Coupon code not valid.');
      }
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(err instanceof Error ? err.message : 'Could not validate coupon.');
    } finally {
      setCouponLoading(false);
    }
  }

  function handleRemoveCoupon() {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // GA4 `initiate_checkout` — v2.0 semantics: fires on the FIRST Pay
    // click, BEFORE validation. Captures Pay-button intent (including
    // half-filled bounces). Deduped once per browser via bw_ga4_ic_fired.
    trackGa4EventOnce('initiate_checkout');
    setTouched({ firstName: true, lastName: true, email: true, city: true, phone: true, occupation: true });
    const allErrors = validateFields(fields, countryCode);
    setErrors(allErrors);
    if (Object.keys(allErrors).length > 0) {
      const firstErrorKey = Object.keys(allErrors)[0] as keyof FormFields;
      document.getElementById(`field-${firstErrorKey}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setLoading(true);
    try {
      // Send the enriched body so create-order can pack the customer +
      // attribution data into Razorpay notes → webhook reads it back after
      // payment.captured (bypasses the UPI-away browser-return dependency).
      const utmForOrder = readUtmCookie();
      const fbclidForOrder =
        typeof document !== 'undefined'
          ? (document.cookie.match(/(?:^|;\s*)bw_fbclid=([^;]*)/)?.[1] ?? '')
          : '';
      const selectedCountryForOrder =
        COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];
      const orderRes = await fetch('/api/razorpay/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          couponCode: appliedCoupon?.code ?? '',
          customer: {
            firstName: fields.firstName.trim(),
            lastName:  fields.lastName.trim(),
            email:     fields.email.trim(),
            city:      fields.city.trim(),
            phone:     fields.phone.trim(),
            countryCode,
            dialCode:  selectedCountryForOrder.dial,
            occupation: fields.occupation,
          },
          utm: utmForOrder,
          fbclid: decodeURIComponent(fbclidForOrder),
          bumps,
        }),
      });
      if (!orderRes.ok) {
        const err = await orderRes.json();
        throw new Error(err.error ?? 'Could not initiate payment.');
      }

      const { orderId, keyId, amount, currency, coupon, freeOrder, freeOrderToken, orderType: rawOrderType } =
        (await orderRes.json()) as {
          orderId: string;
          keyId: string;
          amount: number;
          currency: string;
          coupon: CouponResult | null;
          orderType?: string;
          freeOrder?: boolean;
          freeOrderToken?: string;
        };
      const orderType: OrderType = rawOrderType
        ? parseOrderType(rawOrderType)
        : getOrderType(bumps);

      if (appliedCoupon && (!coupon || !coupon.ok)) {
        throw new Error('Coupon is no longer valid. Please remove it and try again.');
      }

      const selectedCountry = COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];

      // Free-order branch (tgotest2025 = 100% off)
      if (freeOrder && freeOrderToken && coupon?.ok) {
        await handleFreeOrderSuccess({
          orderId,
          freeOrderToken,
          couponCode: coupon.code,
          dialCode: selectedCountry.dial,
          orderType,
        });
        return;
      }

      if (typeof window.Razorpay === 'undefined') {
        throw new Error('Payment system unavailable. Please refresh and try again.');
      }

      // ── Meta CAPI `InitiateCheckout` — fires ONCE per email per browser,
      // only on the paid path, after form validation passed + Razorpay
      // order created + modal about to open. Fire-and-forget so payment
      // is never blocked. localStorage keyed by sha256(email) — a
      // different email = fresh fire (different real intent).
      void fireMetaInitiateCheckoutOnce({
        email:      fields.email.trim(),
        customer: {
          firstName: fields.firstName.trim(),
          lastName:  fields.lastName.trim(),
          email:     fields.email.trim(),
          city:      fields.city.trim(),
          phone:     fields.phone.trim(),
          countryCode,
          dialCode:  selectedCountry.dial,
          occupation: fields.occupation,
        },
      });

      const rzp = new window.Razorpay({
        key: keyId ?? process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID ?? '',
        amount,
        currency,
        order_id: orderId,
        name: 'BodyWorx',
        description: ORDER_DESCRIPTIONS[orderType],
        prefill: {
          name: `${fields.firstName.trim()} ${fields.lastName.trim()}`,
          email: fields.email.trim(),
          contact: `${selectedCountry.dial}${fields.phone.trim()}`,
        },
        theme: { color: CHECKOUT_CONFIG.razorpayModal.themeColor },
        handler: async (response) => {
          await handlePaymentSuccess(response, selectedCountry.dial, {
            orderType,
            amountRupees: amount / 100,
          });
        },
        modal: { ondismiss: () => setLoading(false) },
      });
      rzp.open();
    } catch (err) {
      setLoading(false);
      const msg = err instanceof Error ? err.message : 'Something went wrong. Please try again.';
      showToast(msg);
    }
  }

  async function handleFreeOrderSuccess(params: {
    orderId: string;
    freeOrderToken: string;
    couponCode: string;
    dialCode: string;
    orderType: OrderType;
  }) {
    try {
      const utm = readUtmCookie();
      // Free-coupon path bypasses Razorpay entirely (₹0 orders), so the
      // Razorpay webhook can't fire. This tiny route handles Pabbly only
      // for QA rows; Meta CAPI is deliberately skipped for free orders.
      const verifyRes = await fetch('/api/checkout/free-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: params.orderId,
          freeOrderToken: params.freeOrderToken,
          couponCode: params.couponCode,
          orderType: params.orderType,
          customer: {
            firstName: fields.firstName.trim(),
            lastName: fields.lastName.trim(),
            email: fields.email.trim(),
            city: fields.city.trim(),
            phone: fields.phone.trim(),
            countryCode,
            dialCode: params.dialCode,
            occupation: fields.occupation,
          },
          utm,
          eventSourceUrl: typeof window !== 'undefined' ? window.location.href : undefined,
        }),
      });
      const result = await verifyRes.json();
      if (!result.success) throw new Error(result.error ?? 'Free registration failed.');
      // Stash hashed identifiers in sessionStorage so the next PageView
      // (/thank-you) carries Manual Advanced Matching data — same hashes as
      // server CAPI sends, so Meta sees a consistent user_data block across
      // browser + server.
      await writeMam({
        email: fields.email.trim(),
        phone: `${params.dialCode}${fields.phone.trim()}`,
        firstName: fields.firstName.trim(),
        lastName: fields.lastName.trim(),
        city: fields.city.trim(),
        country: countryCode,
      });
      router.push(
        buildTYUrl({
          amount: 0,
          currency: result.currency ?? 'INR',
          free: true,
          orderType: params.orderType,
        }),
      );
    } catch (err) {
      setLoading(false);
      const msg = err instanceof Error ? err.message : 'Could not complete free registration.';
      showToast(msg);
    }
  }

  async function handlePaymentSuccess(
    response: RazorpayResponse,
    dialCode: string,
    order: { orderType: OrderType; amountRupees: number },
  ) {
    try {
      // Pabbly + Meta CAPI Purchase/sales are now fired server-to-server
      // by /api/razorpay/webhook when Razorpay POSTs `payment.captured` —
      // decouples our reporting from whether the user's browser returns
      // (UPI-away users no longer disappear). Nothing to POST here.
      await writeMam({
        email: fields.email.trim(),
        phone: `${dialCode}${fields.phone.trim()}`,
        firstName: fields.firstName.trim(),
        lastName: fields.lastName.trim(),
        city: fields.city.trim(),
        country: countryCode,
      });
      router.push(
        buildTYUrl({
          amount: order.amountRupees,
          currency: CHECKOUT_CONFIG.currency,
          orderType: order.orderType,
        }),
      );
    } catch (err) {
      setLoading(false);
      const msg =
        err instanceof Error
          ? err.message
          : 'Payment received but something went wrong. Please contact us.';
      showToast(msg);
    }
    // `response` (payment ID/order ID/signature) is intentionally unused
    // client-side now — the webhook path receives everything it needs
    // directly from Razorpay. `dialCode` still used in the writeMam call
    // above via the closure over the outer scope's fields.
    void response;
    void dialCode;
  }

  /**
   * Meta CAPI `InitiateCheckout` — deduped by sha256(email). Fired
   * fire-and-forget between create-order returning and Razorpay modal
   * opening. Payment flow is NEVER blocked by this call.
   */
  async function fireMetaInitiateCheckoutOnce(params: {
    email: string;
    customer: {
      firstName: string;
      lastName: string;
      email: string;
      city: string;
      phone: string;
      countryCode: string;
      dialCode: string;
      occupation?: string;
    };
  }) {
    try {
      const emailNorm = params.email.toLowerCase();
      const bytes = new TextEncoder().encode(emailNorm);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const emailHash = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

      const KEY = 'bw_ic_fired';
      let existing: string | null = null;
      try {
        existing = window.localStorage.getItem(KEY);
      } catch { /* private mode — best effort */ }
      if (existing === emailHash) return;

      const res = await fetch('/api/meta/initiate-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: params.customer,
          eventSourceUrl: window.location.href,
        }),
      });
      if (res.ok) {
        try { window.localStorage.setItem(KEY, emailHash); } catch { /* ignore */ }
      }
    } catch {
      // Never surface analytics errors to the buyer mid-checkout.
    }
  }

  /**
   * Meta CAPI `QualifiedLead` — fired ONCE per browser the first time
   * the visitor selects "Working Professional" in the occupation
   * dropdown. Uses whatever identifiers are already in the form at that
   * moment (email may or may not be filled yet). Fire-and-forget so the
   * dropdown selection is never blocked.
   */
  async function fireMetaQualifiedLeadOnce(customer: {
    firstName: string;
    lastName: string;
    email: string;
    city: string;
    phone: string;
    countryCode: string;
    dialCode: string;
  }) {
    try {
      if (typeof window === 'undefined') return;
      const KEY = 'bw_ql_fired';
      let existing: string | null = null;
      try {
        existing = window.localStorage.getItem(KEY);
      } catch { /* private mode — best effort */ }
      if (existing === '1') return;

      // Stamp BEFORE the fetch so a fast browse-away can't double-fire.
      try { window.localStorage.setItem(KEY, '1'); } catch { /* ignore */ }

      await fetch('/api/meta/qualified-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer,
          eventSourceUrl: window.location.href,
        }),
        keepalive: true,
      });
    } catch {
      // Never surface analytics errors to the buyer.
    }
  }

  return (
    <>
      <MobileBumpBar
        bumps={bumps}
        onToggle={toggleBump}
        hidden={bumpsInView}
        totalRupees={finalRupees}
      />

      {/* Toast */}
      {toast && (
        <div
          role="alert"
          className="fixed bottom-6 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-3 rounded-2xl px-4 py-3 text-sm text-white shadow-xl"
          style={{ background: C.black }}
        >
          <span className="flex-1">{toast}</span>
          <button
            onClick={() => setToast(null)}
            aria-label="Dismiss"
            className="shrink-0 rounded-full p-1 text-white/70 hover:text-white"
          >
            <X weight="bold" className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.35fr_1fr] lg:gap-10">
        {/* LEFT: form (renders below summary on mobile) */}
        <m.div
          variants={fadeUp}
          initial="hidden"
          animate="show"
          className="order-2 overflow-hidden rounded-3xl p-5 sm:p-6 md:p-8 lg:order-1"
          style={{ background: 'white', border: `1px solid ${C.line}`, boxShadow: '0 30px 80px -40px rgba(199,58,87,0.25)' }}
        >
          <h2 className="font-heading text-[20px] font-extrabold sm:text-[22px]" style={{ color: C.ink }}>
            Your Details
          </h2>
          <p className="mt-1 text-[13.5px]" style={{ color: C.inkMuted }}>
            We&apos;ll send your Zoom link and welcome guide to this email.
          </p>

          <form onSubmit={handleSubmit} noValidate className="mt-7">
            {/* `minmax(0, 1fr)` lets columns shrink below their content width
                so a wide child (like the coupon button) can't force the
                grid wider than its parent on narrow phones. */}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
                <Field
                  id="firstName"
                  label="First Name"
                  placeholder="Priya"
                  value={fields.firstName}
                  error={errors.firstName}
                  touched={touched.firstName}
                  onChange={(v) => handleChange('firstName', v)}
                  onBlur={() => handleBlur('firstName')}
                  autoComplete="given-name"
                />
                <Field
                  id="lastName"
                  label="Last Name"
                  placeholder="Sharma"
                  value={fields.lastName}
                  error={errors.lastName}
                  touched={touched.lastName}
                  onChange={(v) => handleChange('lastName', v)}
                  onBlur={() => handleBlur('lastName')}
                  autoComplete="family-name"
                />
              </div>

              <Field
                id="email"
                label="Email Address"
                type="email"
                placeholder="priya@example.com"
                value={fields.email}
                error={errors.email}
                touched={touched.email}
                onChange={(v) => handleChange('email', v)}
                onBlur={() => handleBlur('email')}
                autoComplete="email"
                inputMode="email"
              />

              <Field
                id="city"
                label="Town / City"
                placeholder="Mumbai"
                value={fields.city}
                error={errors.city}
                touched={touched.city}
                onChange={(v) => handleChange('city', v)}
                onBlur={() => handleBlur('city')}
                autoComplete="address-level2"
              />

              <div id="field-phone" className="flex flex-col">
                <label htmlFor="phone" className="mb-1.5 text-[13px] font-semibold" style={{ color: C.ink }}>
                  Phone Number <span style={{ color: C.brand }}>*</span>
                </label>
                <PhoneInput
                  value={fields.phone}
                  countryCode={countryCode}
                  onValueChange={(v) => handleChange('phone', v)}
                  onCountryChange={(code) => {
                    setCountryCode(code);
                    if (touched.phone) {
                      const newErrors = validateFields(fields, code);
                      setErrors((e) => ({ ...e, phone: newErrors.phone }));
                    }
                  }}
                  error={errors.phone}
                  touched={touched.phone}
                  onBlur={() => handleBlur('phone')}
                />
                <span
                  role="alert"
                  className={[
                    'mt-1 text-[11.5px] transition-opacity',
                    touched.phone && !!errors.phone ? 'opacity-100' : 'opacity-0',
                  ].join(' ')}
                  style={{ color: '#DC2626' }}
                >
                  {errors.phone ?? ' '}
                </span>
              </div>

              {/* Occupation — fires the "QualifiedLead" Meta CAPI custom
                  event when the user picks "Working Professional". Deduped
                  once per browser via bw_ql_fired. */}
              <div id="field-occupation" className="flex flex-col">
                <label id="occupation-label" htmlFor="occupation" className="mb-1.5 text-[13px] font-semibold" style={{ color: C.ink }}>
                  Are you a working professional or homemaker? <span style={{ color: C.brand }}>*</span>
                </label>
                <OccupationSelect
                  value={fields.occupation}
                  hasError={touched.occupation && !!errors.occupation}
                  onSelect={(next) => {
                      handleChange('occupation', next);
                      // Selecting counts as touching the field; validate the
                      // new value directly (handleBlur would see stale state).
                      setTouched((t) => ({ ...t, occupation: true }));
                      setErrors((e) => ({ ...e, occupation: undefined }));
                      if (next === 'Working Professional') {
                        void fireMetaQualifiedLeadOnce({
                          firstName: fields.firstName.trim(),
                          lastName:  fields.lastName.trim(),
                          email:     fields.email.trim(),
                          city:      fields.city.trim(),
                          phone:     fields.phone.trim(),
                          countryCode,
                          dialCode:  (COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0]).dial,
                        });
                      }
                  }}
                  onDismiss={() => {
                    // Closed without picking → behave like a blur.
                    if (!fields.occupation) handleBlur('occupation');
                  }}
                />
                <span
                  role="alert"
                  className={[
                    'mt-1 text-[11.5px] transition-opacity',
                    touched.occupation && !!errors.occupation ? 'opacity-100' : 'opacity-0',
                  ].join(' ')}
                  style={{ color: '#DC2626' }}
                >
                  {errors.occupation ?? ' '}
                </span>
              </div>

              {/* Coupon */}
              <CouponSection
                appliedCoupon={appliedCoupon}
                couponOpen={couponOpen}
                couponInput={couponInput}
                couponLoading={couponLoading}
                couponError={couponError}
                onOpen={() => setCouponOpen(true)}
                onInputChange={(v) => {
                  setCouponInput(v);
                  if (couponError) setCouponError(null);
                }}
                onApply={handleApplyCoupon}
                onRemove={handleRemoveCoupon}
              />

              {/* Order bumps — observed by the mobile sticky bar, which hides
                  while this section is on screen. */}
              <div ref={bumpsRef} id="order-bumps" className="grid grid-cols-[minmax(0,1fr)] gap-4">
                {ORDER_BUMPS.map((b) => (
                  <OrderBumpCard
                    key={b.key}
                    bump={b}
                    checked={bumps[b.key]}
                    onToggle={() => toggleBump(b.key)}
                  />
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              aria-busy={loading}
              className="group mt-7 inline-flex w-full min-h-[56px] items-center justify-center gap-2 rounded-2xl py-4 font-heading text-[15px] font-bold text-white shadow-lg transition-transform duration-200 hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60 sm:text-[16px]"
              style={{
                background: `linear-gradient(180deg, ${C.brand}, ${C.deep})`,
                boxShadow: '0 18px 40px -14px rgba(199,58,87,0.55)',
              }}
            >
              {loading ? (
                <>
                  <Spinner /> Processing…
                </>
              ) : finalRupees === 0 ? (
                <>
                  Complete Free Registration
                  <ArrowRight weight="bold" className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </>
              ) : (
                <>
                  Place Your Order · ₹{finalRupees.toLocaleString('en-IN')}
                  <ArrowRight weight="bold" className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </button>

            <div className="mt-4 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[10.5px] sm:text-[11.5px]" style={{ color: C.inkMuted }}>
              <span className="inline-flex items-center gap-1 whitespace-nowrap sm:gap-1.5">
                <Lock weight="fill" className="h-3 w-3 shrink-0" style={{ color: C.brand }} /> Razorpay Secured
              </span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">SSL Encrypted</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">Instant Refund Guarantee</span>
            </div>

            <p className="mt-5 text-center text-[12px] leading-relaxed" style={{ color: C.inkMuted }}>
              Your personal data will be used to process your order, support your experience, and for other purposes
              described in our{' '}
              <a href="#" className="font-semibold underline" style={{ color: C.brand }}>
                privacy policy
              </a>
              .
            </p>

            {/* Payment method strip */}
            <PaymentMethods />
          </form>
        </m.div>

        {/* RIGHT: sticky summary */}
        <m.aside
          variants={fadeUp}
          initial="hidden"
          animate="show"
          aria-label="Order summary"
          ref={summaryRef}
          className="order-1 self-start overflow-hidden rounded-3xl p-4 sm:p-5 md:p-7 lg:order-2 lg:sticky lg:p-7"
          style={{
            background: 'white',
            border: `1px solid ${C.line}`,
            boxShadow: '0 30px 80px -40px rgba(199,58,87,0.25)',
            top: summaryTop,
          }}
        >
          <OrderSummary finalRupees={finalRupees} appliedCoupon={appliedCoupon} bumps={bumps} />
        </m.aside>
      </div>
    </>
  );
}

const ORDER_DESCRIPTIONS: Record<OrderType, string> = {
  challenge_only: '5-Day Postpartum Recovery Challenge',
  challenge_recording: '5-Day Challenge + Recordings',
  challenge_call: '5-Day Challenge + Private Call',
  challenge_recording_call: '5-Day Challenge + Recordings + Private Call',
};

function buildTYUrl({
  amount,
  currency,
  free,
  orderType,
}: {
  amount: number;
  currency: string;
  free?: boolean;
  orderType: OrderType;
}) {
  const utm = readUtmCookie();
  const params = new URLSearchParams({ funnel: 'postpartum-5day' });
  if (utm.source) params.set('utm_source', utm.source);
  if (utm.medium) params.set('utm_medium', utm.medium);
  if (utm.campaign) params.set('utm_campaign', utm.campaign);
  if (utm.content) params.set('utm_content', utm.content);
  if (utm.term) params.set('utm_term', utm.term);
  if (utm.id) params.set('utm_id', utm.id);
  if (typeof amount === 'number') params.set('amt', String(amount));
  if (currency) params.set('cur', currency);
  if (free) params.set('free', '1');
  params.set('order_type', orderType);
  return `${THANK_YOU_PATHS[orderType]}?${params.toString()}`;
}

// ── Order summary card ───────────────────────────────────────────────────────
const RECAP: { title: string; value: number }[] = [
  { title: '5-Day Recovery Challenge', value: 2700 },
  { title: 'DR Gap Check & Analysis', value: 900 },
  { title: 'Core & Pelvic Floor Safety Check', value: 900 },
  { title: 'Posture & Back Pain Fix', value: 900 },
  { title: 'Tummy-Flattening Food Guide', value: 1100 },
  { title: 'Personalized Welcome Video', value: 1700 },
  { title: 'Safe Exercise Starter Guide', value: 900 },
  { title: '20 Mom Secrets Guide', value: 900 },
];

function OrderSummary({
  finalRupees,
  appliedCoupon,
  bumps,
}: {
  finalRupees: number;
  appliedCoupon: CouponSuccess | null;
  bumps: BumpSelection;
}) {
  const selectedBumps = ORDER_BUMPS.filter((b) => bumps[b.key]);
  const subtotalRupees = CHECKOUT_CONFIG.amountRupeesNumeric + bumpsTotalRupees(bumps);
  const discountAmount = subtotalRupees - finalRupees;
  // Mobile-only accordion state. lg+ ignores this and always shows content.
  const [open, setOpen] = useState(false);

  return (
    <>
      {/* ── Mobile-only collapsed header (tap to toggle) ──────────────── */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="order-summary-details"
        className="-mx-1 flex w-[calc(100%+0.5rem)] items-center justify-between gap-3 rounded-2xl px-1 py-1 text-left transition-colors lg:hidden lg:pointer-events-none"
      >
        <div>
          <p className="text-[10.5px] font-bold uppercase tracking-[0.2em]" style={{ color: C.deep }}>
            Order Summary
          </p>
          <p className="mt-0.5 text-[12.5px]" style={{ color: C.inkMuted }}>
            {open ? 'Tap to hide details' : 'Tap to view details'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="font-heading text-[22px] font-extrabold leading-none" style={{ color: C.brand }}>
            {finalRupees === 0 ? 'FREE' : `₹${finalRupees.toLocaleString('en-IN')}`}
          </span>
          <span
            aria-hidden="true"
            className="grid h-7 w-7 place-items-center rounded-full"
            style={{ background: C.whisper, border: `1px solid ${C.line}` }}
          >
            <CaretDown
              weight="bold"
              className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
              style={{ color: C.deep }}
            />
          </span>
        </div>
      </button>

      {/* ── Expandable content — always visible on lg+ ───────────────── */}
      <div
        id="order-summary-details"
        className={[
          open ? 'mt-5 block' : 'hidden',
          'lg:mt-0 lg:block',
        ].join(' ')}
      >
        {/* Desktop-only header (mobile uses the accordion button above) */}
        <div className="hidden lg:block">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.2em]" style={{ color: C.deep }}>
            Order Summary
          </p>
          <h2 className="mt-2 font-heading text-[20px] font-extrabold leading-snug sm:text-[22px]" style={{ color: C.ink }}>
            5-Day Postpartum Recovery Challenge
          </h2>
        </div>

        {/* Mobile expansion: show challenge name here so the desktop header
            doesn't duplicate it when collapsed → expanded on mobile. */}
        <h2 className="font-heading text-[20px] font-extrabold leading-snug sm:text-[22px] lg:hidden" style={{ color: C.ink }}>
          5-Day Postpartum Recovery Challenge
        </h2>

        <div
          className="mt-3 inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-[10.5px] font-semibold sm:text-[11px]"
          style={{ background: C.blush, color: C.deep }}
        >
          <Clock weight="fill" className="h-3 w-3 shrink-0" />
          <span className="truncate">Starts {CHECKOUT_CONFIG.webinarDate} · {CHECKOUT_CONFIG.webinarTimes}</span>
        </div>

      {/* Item line */}
      <div className="mt-5 flex items-start gap-3 rounded-2xl p-3" style={{ background: C.whisper, border: `1px solid ${C.line}` }}>
        <div
          className="grid h-12 w-12 shrink-0 place-items-center rounded-xl sm:h-14 sm:w-14"
          style={{ background: `linear-gradient(160deg, ${C.brand}, ${C.deep})` }}
        >
          <span className="font-heading text-[10px] font-extrabold uppercase tracking-[0.16em] text-white sm:text-[10.5px] sm:tracking-[0.18em]">
            5-DAY
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-semibold leading-snug sm:text-[14px]" style={{ color: C.ink }}>
            5-Day Recovery Challenge × 1
          </p>
          <p className="mt-0.5 text-[11px] sm:text-[11.5px]" style={{ color: C.inkMuted }}>
            Live · Physio-led · Zoom
          </p>
        </div>
        <div className="shrink-0 text-right font-heading text-[14px] font-bold sm:text-[15px]" style={{ color: C.ink }}>
          ₹{CHECKOUT_CONFIG.amountRupeesNumeric}
        </div>
      </div>

      {/* Selected add-ons */}
      {selectedBumps.map((b) => (
        <div
          key={b.key}
          className="mt-2 flex items-start gap-3 rounded-2xl p-3"
          style={{ background: '#FFFBEB', border: '1px dashed #F59E0B' }}
        >
          <div
            className="grid h-12 w-12 shrink-0 place-items-center rounded-xl sm:h-14 sm:w-14"
            style={{ background: '#FEF3C7' }}
          >
            <span className="font-heading text-[10px] font-extrabold uppercase tracking-[0.12em] sm:text-[10.5px]" style={{ color: '#B45309' }}>
              ADD-ON
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-semibold leading-snug sm:text-[14px]" style={{ color: C.ink }}>
              {b.summaryTitle}
            </p>
            <p className="mt-0.5 text-[11px] sm:text-[11.5px]" style={{ color: C.inkMuted }}>
              {b.summarySub}
            </p>
          </div>
          <div className="shrink-0 text-right font-heading text-[14px] font-bold sm:text-[15px]" style={{ color: C.ink }}>
            ₹{b.price.toLocaleString('en-IN')}
          </div>
        </div>
      ))}

      {/* Included items */}
      <div className="mt-4 space-y-1.5">
        <p className="text-[10.5px] font-bold uppercase tracking-[0.16em]" style={{ color: C.inkMuted }}>
          Plus 7 instant-access bonuses
        </p>
        <ul className="space-y-1.5 text-[12px] sm:text-[12.5px]" style={{ color: C.inkSoft }}>
          {RECAP.slice(1).map((r) => (
            <li key={r.title} className="flex items-start gap-2">
              <CheckCircle weight="fill" className="mt-[3px] h-3.5 w-3.5 shrink-0" style={{ color: C.brand }} />
              <span className="flex-1 leading-snug">{r.title}</span>
              <span className="shrink-0 font-medium" style={{ color: C.inkMuted }}>
                <s>₹{r.value}</s>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="my-5 h-px" style={{ background: C.line }} />

      {appliedCoupon && (
        <div
          className="mb-4 flex items-start gap-2 rounded-xl p-3"
          style={{ background: '#ECFDF5', border: '1px solid #A7F3D0' }}
        >
          <CheckCircle weight="fill" className="mt-0.5 h-4 w-4 shrink-0" style={{ color: '#059669' }} />
          <div>
            <p className="text-[12.5px] font-semibold" style={{ color: '#065F46' }}>
              Coupon <span className="font-mono uppercase">{appliedCoupon.code}</span> applied
            </p>
            <p className="text-[11px]" style={{ color: '#047857' }}>
              {appliedCoupon.discountReason} · You save ₹{discountAmount}
            </p>
          </div>
        </div>
      )}

      {/* Totals */}
      <div className="space-y-2 text-[13.5px]">
        <div className="flex justify-between" style={{ color: C.inkSoft }}>
          <span>Subtotal</span>
          <span>₹{subtotalRupees.toLocaleString('en-IN')}</span>
        </div>
        <div className="flex justify-between" style={{ color: C.inkSoft }}>
          <span>Total Bonus Value</span>
          <s
            className="decoration-[2.5px] underline-offset-2"
            style={{ color: C.inkSoft, textDecorationColor: '#EF4444' }}
          >
            ₹{(VALUE_TOTAL - 2700).toLocaleString('en-IN')}
          </s>
        </div>
        {appliedCoupon && (
          <div className="flex justify-between font-semibold" style={{ color: C.brand }}>
            <span>Discount ({appliedCoupon.code})</span>
            <span>−₹{discountAmount}</span>
          </div>
        )}
      </div>

      <div className="my-4 h-px" style={{ background: C.line }} />

      <div className="flex items-baseline justify-between gap-3">
        <span className="font-heading text-[13px] font-bold uppercase tracking-[0.12em] sm:text-[14px] sm:tracking-[0.14em]" style={{ color: C.ink }}>
          Total
        </span>
        <div className="text-right">
          <div className="font-heading text-[26px] font-extrabold leading-none sm:text-[32px]" style={{ color: C.brand }}>
            {finalRupees === 0 ? 'FREE' : `₹${finalRupees.toLocaleString('en-IN')}.00`}
          </div>
          {finalRupees < subtotalRupees && (
            <s className="text-[12px] sm:text-[12.5px]" style={{ color: C.inkMuted }}>
              ₹{subtotalRupees.toLocaleString('en-IN')}
            </s>
          )}
        </div>
      </div>

      {/* Method */}
      <div
        className="mt-5 flex items-start gap-3 rounded-2xl p-3"
        style={{ background: C.whisper, border: `1px solid ${C.line}` }}
      >
        <CreditCard weight="duotone" className="h-5 w-5 shrink-0" style={{ color: C.brand }} />
        <div className="text-[12.5px]">
          <p className="font-semibold" style={{ color: C.ink }}>
            UPI · Cards · NetBanking
          </p>
          <p className="mt-0.5" style={{ color: C.inkMuted }}>
            Pay securely via Razorpay.
          </p>
        </div>
      </div>

      <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[12px]" style={{ color: C.inkMuted }}>
        <ShieldCheck weight="fill" className="h-3.5 w-3.5" style={{ color: C.brand }} />
        100% Money-Back Guarantee
      </p>
      </div>
    </>
  );
}

// ── Order bumps ──────────────────────────────────────────────────────────────
type OrderBump = {
  key: keyof BumpSelection;
  price: number;
  badge: string;
  badgeBg: string;
  title: string;
  description: string;
  bullets: string[];
  summaryTitle: string;
  summarySub: string;
  /** Short label for the mobile sticky bar. */
  barTitle: string;
};

const ORDER_BUMPS: OrderBump[] = [
  {
    key: 'recording',
    price: BUMP_PRICES.recording,
    badge: 'Recommended',
    badgeBg: C.brand,
    title: 'Challenge recordings, all 5 days',
    description:
      'Attend live, then keep all 5 days for good. Rewatch and redo the exercises whenever you need.',
    bullets: [
      'Full recordings of all 5 live sessions',
      'Lifetime access, no expiry date',
      'Catch up if a feed or nap clashes with a live session',
      'Redo the exercises at your own pace, as many times as you need',
      `Your live seat is still included in the ₹${CHECKOUT_CONFIG.amountRupeesNumeric}`,
    ],
    summaryTitle: 'Challenge Recordings (5 days)',
    barTitle: 'Recordings, all 5 days',
    summarySub: 'Lifetime access · Shared after Day 5',
  },
  {
    key: 'call',
    price: BUMP_PRICES.call,
    badge: 'One-on-one',
    badgeBg: '#059669',
    title: 'Private 1:1 call with Dr. Ankita',
    description:
      'Dr. Ankita takes your call herself. You do the exercises with her, and she tells you what to do next.',
    bullets: [
      'A private one-on-one call, not a group session',
      'Do the recovery exercises live with her',
      'Suggestions based on how your core and pelvic floor respond',
      'Ask your questions directly, with no group and no waiting',
      'Slot booked after registration',
    ],
    summaryTitle: 'Private 1:1 Call with Dr. Ankita',
    barTitle: '1:1 call with Dr. Ankita',
    summarySub: 'One-on-one · Book your slot after payment',
  },
];

function OrderBumpCard({
  bump,
  checked,
  onToggle,
}: {
  bump: OrderBump;
  checked: boolean;
  onToggle: () => void;
}) {
  const priceLabel = `₹${bump.price.toLocaleString('en-IN')}`;
  return (
    <label
      htmlFor={`bump-${bump.key}`}
      className={[
        'relative block cursor-pointer rounded-2xl p-4 transition-[background,transform] duration-300 sm:p-5',
        checked ? '' : 'bw-bump-idle',
      ].join(' ')}
      style={{
        background: checked ? '#FFF7E6' : '#FFFCF5',
        boxShadow: checked ? '0 10px 30px -18px rgba(217,119,6,0.6)' : undefined,
      }}
    >
      {/* Dashed border drawn in SVG so the dashes can "march" around the
          rounded corners (CSS dashed borders can't be animated). */}
      <svg
        aria-hidden="true"
        className="bw-bump-border pointer-events-none absolute inset-[1px] h-[calc(100%-2px)] w-[calc(100%-2px)] overflow-visible"
      >
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          rx="15"
          ry="15"
          fill="none"
          strokeWidth="2"
          stroke={checked ? '#D97706' : '#F59E0B'}
        />
      </svg>
      <div className="relative flex items-start gap-3 sm:gap-4">
        <input
          id={`bump-${bump.key}`}
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          className="bw-bump-check mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-amber-500 peer-focus-visible:ring-offset-2"
          style={{
            background: checked ? '#F59E0B' : 'white',
            border: `2px solid ${checked ? '#F59E0B' : '#E2A33A'}`,
          }}
        >
          {checked && <Check weight="bold" className="h-4 w-4 text-white" />}
        </span>

        <div className="min-w-0 flex-1">
          <span
            className="bw-bump-badge inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-white"
            style={{ background: bump.badgeBg }}
          >
            <span className="bw-bump-badge-dot inline-block h-1.5 w-1.5 rounded-full bg-white" />
            {bump.badge}
          </span>

          <div className="mt-2 flex items-start justify-between gap-3">
            <p className="font-heading text-[15px] font-bold leading-snug sm:text-[16.5px]" style={{ color: C.ink }}>
              {bump.title}
            </p>
            <span className="shrink-0 font-heading text-[15px] font-extrabold sm:text-[16.5px]">
              <span className="bw-bump-price" style={checked ? { color: '#D97706', background: 'none' } : undefined}>
                + {priceLabel}
              </span>
            </span>
          </div>

          <p className="mt-1.5 text-[13px] leading-relaxed sm:text-[13.5px]" style={{ color: C.inkSoft }}>
            {bump.description}
          </p>

          <ul className="mt-3 space-y-1.5">
            {bump.bullets.map((t) => (
              <li key={t} className="flex items-start gap-2 text-[12.5px] leading-snug sm:text-[13px]" style={{ color: C.inkSoft }}>
                <Check weight="bold" className="mt-[2px] h-3.5 w-3.5 shrink-0" style={{ color: '#059669' }} />
                <span>{t}</span>
              </li>
            ))}
          </ul>

          <p
            className="mt-3 text-[11.5px] font-extrabold uppercase tracking-[0.12em]"
            style={{ color: checked ? '#059669' : C.deep }}
          >
            {checked ? (
              '✓ Added to your order'
            ) : (
              <>
                <span className="bw-bump-nudge" aria-hidden="true">👉</span> Tap to add for {priceLabel} more
              </>
            )}
          </p>
        </div>
      </div>
    </label>
  );
}

// ── Mobile sticky bump bar (< lg) ───────────────────────────────────────────
// Compact add-on toggles pinned to the bottom of the screen. Shares state
// with the full bump cards, so ticking either updates both.
function MobileBumpBar({
  bumps,
  onToggle,
  hidden,
  totalRupees,
}: {
  bumps: BumpSelection;
  onToggle: (key: keyof BumpSelection) => void;
  hidden: boolean;
  totalRupees: number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Reserve space at the page bottom so the bar never covers the footer.
  // offsetHeight is 0 on lg+ (display:none), so desktop gets no padding.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => {
      document.body.style.paddingBottom = `${el.offsetHeight}px`;
    };
    apply();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null;
    ro?.observe(el);
    window.addEventListener('resize', apply);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', apply);
      document.body.style.paddingBottom = '';
    };
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden={hidden}
      className={[
        'fixed inset-x-0 bottom-0 z-40 transition-transform duration-300 ease-out lg:hidden',
        hidden ? 'pointer-events-none translate-y-full' : 'translate-y-0',
      ].join(' ')}
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div
        className="border-t px-3 pb-3 pt-2.5 backdrop-blur"
        style={{
          background: 'rgba(255,255,255,0.96)',
          borderColor: C.line,
          boxShadow: '0 -12px 30px -14px rgba(199,58,87,0.35)',
        }}
      >
        <div className="mb-2 flex items-center justify-between gap-2 px-1">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.14em]" style={{ color: C.deep }}>
            ✨ Add to your order
          </p>
          <p className="text-[12px] font-semibold" style={{ color: C.inkSoft }}>
            Total{' '}
            <span className="font-heading text-[14px] font-extrabold" style={{ color: C.brand }}>
              {totalRupees === 0 ? 'FREE' : `₹${totalRupees.toLocaleString('en-IN')}`}
            </span>
          </p>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {ORDER_BUMPS.map((b) => {
            const checked = bumps[b.key];
            return (
              <button
                key={b.key}
                type="button"
                role="checkbox"
                aria-checked={checked}
                tabIndex={hidden ? -1 : 0}
                onClick={() => onToggle(b.key)}
                className={[
                  'flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors',
                  checked ? '' : 'bw-bump-idle',
                ].join(' ')}
                style={{
                  background: checked ? '#FFF7E6' : '#FFFCF5',
                  border: `1.5px dashed ${checked ? '#D97706' : '#F59E0B'}`,
                }}
              >
                <span
                  aria-hidden="true"
                  className="bw-bump-check grid h-6 w-6 shrink-0 place-items-center rounded-md transition-colors"
                  style={{
                    background: checked ? '#F59E0B' : 'white',
                    border: `2px solid ${checked ? '#F59E0B' : '#E2A33A'}`,
                  }}
                >
                  {checked && <Check weight="bold" className="h-3.5 w-3.5 text-white" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-heading text-[13.5px] font-bold leading-tight" style={{ color: C.ink }}>
                    {b.barTitle}
                  </span>
                  <span
                    className="mt-0.5 block text-[10.5px] font-extrabold uppercase tracking-[0.1em]"
                    style={{ color: checked ? '#059669' : C.deep }}
                  >
                    {checked ? '✓ Added' : 'Tap to add'}
                  </span>
                </span>
                <span className="shrink-0 font-heading text-[14px] font-extrabold">
                  <span
                    className="bw-bump-price"
                    style={checked ? { color: '#D97706', background: 'none' } : undefined}
                  >
                    +₹{b.price.toLocaleString('en-IN')}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── Field component ──────────────────────────────────────────────────────────
function Field({
  id,
  label,
  type = 'text',
  placeholder,
  value,
  error,
  touched,
  onChange,
  onBlur,
  autoComplete,
  inputMode,
}: {
  id: keyof FormFields;
  label: string;
  type?: string;
  placeholder: string;
  value: string;
  error?: string;
  touched: boolean;
  onChange: (v: string) => void;
  onBlur: () => void;
  autoComplete?: string;
  inputMode?: 'text' | 'email' | 'numeric';
}) {
  const hasError = touched && !!error;
  const isValid = touched && !error && value.trim().length > 0;
  return (
    <div id={`field-${id}`} className="flex flex-col">
      <label htmlFor={id} className="mb-1.5 text-[13px] font-semibold" style={{ color: C.ink }}>
        {label} <span style={{ color: C.brand }}>*</span>
      </label>
      <input
        id={id}
        name={id}
        type={type}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        autoComplete={autoComplete}
        inputMode={inputMode}
        aria-invalid={hasError}
        className="w-full rounded-2xl bg-white px-4 py-3 text-[15px] transition-colors focus:outline-none"
        style={{
          color: C.ink,
          border: `1px solid ${hasError ? '#FCA5A5' : isValid ? C.brand : C.line}`,
          boxShadow: hasError ? '0 0 0 3px #FEE2E2' : 'none',
        }}
      />
      <span
        role="alert"
        className={['mt-1 text-[11.5px] transition-opacity', hasError ? 'opacity-100' : 'opacity-0'].join(' ')}
        style={{ color: '#DC2626' }}
      >
        {error ?? ' '}
      </span>
    </div>
  );
}

// ── Phone input ──────────────────────────────────────────────────────────────
function PhoneInput({
  value,
  countryCode,
  onValueChange,
  onCountryChange,
  error,
  touched,
  onBlur,
}: {
  value: string;
  countryCode: string;
  onValueChange: (v: string) => void;
  onCountryChange: (code: string) => void;
  error?: string;
  touched: boolean;
  onBlur: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];

  const filtered = search.trim()
    ? COUNTRIES.filter(
        (c) =>
          c.name.toLowerCase().includes(search.toLowerCase()) ||
          c.dial.includes(search) ||
          c.code.toLowerCase().includes(search.toLowerCase()),
      )
    : COUNTRIES;

  useEffect(() => {
    function handle(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSearch('');
      }
    }
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, []);

  const hasError = touched && !!error;

  return (
    <div
      ref={wrapRef}
      className="relative flex items-stretch rounded-2xl bg-white transition-colors"
      style={{
        border: `1px solid ${hasError ? '#FCA5A5' : C.line}`,
        boxShadow: hasError ? '0 0 0 3px #FEE2E2' : 'none',
      }}
    >
      <button
        type="button"
        className="flex shrink-0 items-center gap-1 rounded-l-2xl px-2.5 py-3 text-[13px] font-semibold transition-colors sm:gap-1.5 sm:px-3 sm:text-[14px]"
        style={{ color: C.ink, borderRight: `1px solid ${C.line}` }}
        onClick={() => setOpen((o) => !o)}
        aria-label="Select country"
        aria-expanded={open}
      >
        <span aria-hidden="true">{selected.flag}</span>
        <span className="tabular-nums">{selected.dial}</span>
        <CaretDown weight="bold" className={`h-3 w-3 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} style={{ color: C.inkMuted }} />
      </button>
      <input
        ref={inputRef}
        type="tel"
        className="min-w-0 flex-1 rounded-r-2xl bg-transparent px-3 py-3 text-[15px] placeholder:opacity-60 focus:outline-none sm:px-3.5"
        style={{ color: C.ink }}
        placeholder={countryCode === 'IN' ? '9876543210' : 'Phone number'}
        value={value}
        onChange={(e) => onValueChange(e.target.value.replace(/\D/g, ''))}
        onBlur={onBlur}
        inputMode="numeric"
        autoComplete="tel-national"
      />
      {open && (
        <div
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 max-h-[320px] overflow-hidden rounded-2xl shadow-xl"
          style={{ background: 'white', border: `1px solid ${C.line}` }}
        >
          <div className="p-2.5" style={{ borderBottom: `1px solid ${C.line}` }}>
            <input
              type="text"
              placeholder="Search country..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
              className="w-full rounded-xl bg-white px-3 py-2 text-[13px] focus:outline-none"
              style={{ color: C.ink, border: `1px solid ${C.line}` }}
            />
          </div>
          <div className="max-h-[240px] overflow-y-auto" role="listbox">
            {filtered.map((c) => (
              <button
                type="button"
                key={c.code}
                role="option"
                aria-selected={c.code === countryCode}
                className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-[13.5px] transition-colors hover:opacity-80"
                style={{
                  background: c.code === countryCode ? C.blush : 'white',
                  color: c.code === countryCode ? C.deep : C.ink,
                  fontWeight: c.code === countryCode ? 600 : 400,
                }}
                onClick={() => {
                  onCountryChange(c.code);
                  setOpen(false);
                  setSearch('');
                  inputRef.current?.focus();
                }}
              >
                <span aria-hidden="true">{c.flag}</span>
                <span className="flex-1">{c.name}</span>
                <span className="tabular-nums" style={{ color: C.inkMuted }}>{c.dial}</span>
              </button>
            ))}
            {filtered.length === 0 && (
              <div className="px-3 py-4 text-center text-[13px]" style={{ color: C.inkMuted }}>
                No results
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Occupation select (custom listbox — native <select> popups can't be themed)
const OCCUPATION_OPTIONS: Exclude<Occupation, ''>[] = ['Working Professional', 'Homemaker'];

function OccupationSelect({
  value,
  hasError,
  onSelect,
  onDismiss,
}: {
  value: Occupation;
  hasError: boolean;
  onSelect: (v: Exclude<Occupation, ''>) => void;
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    function handle(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        onDismiss();
      }
    }
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [open, onDismiss]);

  function openList() {
    const idx = OCCUPATION_OPTIONS.indexOf(value as Exclude<Occupation, ''>);
    setActive(idx >= 0 ? idx : 0);
    setOpen(true);
  }

  function choose(i: number) {
    onSelect(OCCUPATION_OPTIONS[i]);
    setOpen(false);
    btnRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openList();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % OCCUPATION_OPTIONS.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a - 1 + OCCUPATION_OPTIONS.length) % OCCUPATION_OPTIONS.length);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(active);
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false);
      onDismiss();
    }
  }

  const isValid = !!value && !hasError;

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={btnRef}
        id="occupation"
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="occupation-listbox"
        aria-labelledby="occupation-label"
        aria-invalid={hasError}
        onClick={() => (open ? (setOpen(false), onDismiss()) : openList())}
        onKeyDown={onKeyDown}
        className="flex w-full items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 text-left text-[15px] transition-colors focus:outline-none"
        style={{
          color: value ? C.ink : C.inkMuted,
          border: `1px solid ${hasError ? '#FCA5A5' : open || isValid ? C.brand : C.line}`,
          boxShadow: hasError ? '0 0 0 3px #FEE2E2' : open ? `0 0 0 3px ${C.blush}` : 'none',
        }}
      >
        <span className="truncate">{value || 'Select an option'}</span>
        <CaretDown
          weight="bold"
          aria-hidden="true"
          className={`h-4 w-4 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
          style={{ color: open ? C.brand : C.inkMuted }}
        />
      </button>

      {open && (
        <ul
          id="occupation-listbox"
          role="listbox"
          aria-labelledby="occupation-label"
          className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-2xl p-1.5 shadow-xl"
          style={{ background: 'white', border: `1px solid ${C.line}`, boxShadow: '0 20px 40px -20px rgba(199,58,87,0.35)' }}
        >
          {OCCUPATION_OPTIONS.map((opt, i) => {
            const selected = opt === value;
            const highlighted = i === active;
            return (
              <li
                key={opt}
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(i)}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-[14.5px] transition-colors"
                style={{
                  background: highlighted ? C.blush : 'transparent',
                  color: selected || highlighted ? C.deep : C.ink,
                  fontWeight: selected ? 600 : 500,
                }}
              >
                {opt}
                {selected && <Check weight="bold" className="h-4 w-4 shrink-0" style={{ color: C.brand }} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ── Coupon section ───────────────────────────────────────────────────────────
function CouponSection({
  appliedCoupon,
  couponOpen,
  couponInput,
  couponLoading,
  couponError,
  onOpen,
  onInputChange,
  onApply,
  onRemove,
}: {
  appliedCoupon: CouponSuccess | null;
  couponOpen: boolean;
  couponInput: string;
  couponLoading: boolean;
  couponError: string | null;
  onOpen: () => void;
  onInputChange: (v: string) => void;
  onApply: () => void | Promise<void>;
  onRemove: () => void;
}) {
  return (
    <div
      className="rounded-2xl p-4"
      style={{ background: C.whisper, border: `1px solid ${C.line}` }}
    >
      {!appliedCoupon ? (
        !couponOpen ? (
          <button
            type="button"
            onClick={onOpen}
            className="flex w-full items-start gap-2 text-left text-[13px] font-semibold leading-snug transition-colors hover:opacity-80 sm:items-center sm:text-[13.5px]"
            style={{ color: C.brand }}
          >
            <Tag weight="fill" className="mt-[2px] h-4 w-4 shrink-0 sm:mt-0" />
            <span className="min-w-0 flex-1">Have a coupon? Click here to enter your code</span>
          </button>
        ) : (
          <div>
            <label htmlFor="coupon" className="mb-1.5 block text-[13px] font-semibold" style={{ color: C.ink }}>
              Coupon code
            </label>
            <div className="flex w-full gap-2">
              <input
                id="coupon"
                type="text"
                value={couponInput}
                onChange={(e) => onInputChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void onApply();
                  }
                }}
                placeholder="Enter code"
                aria-invalid={!!couponError}
                className="min-w-0 flex-1 rounded-2xl bg-white px-4 py-3 text-[14.5px] uppercase tracking-wider focus:outline-none placeholder:normal-case placeholder:opacity-60"
                style={{
                  color: C.ink,
                  border: `1px solid ${couponError ? '#FCA5A5' : C.line}`,
                  boxShadow: couponError ? '0 0 0 3px #FEE2E2' : 'none',
                }}
              />
              <button
                type="button"
                onClick={onApply}
                disabled={couponLoading || !couponInput.trim()}
                className="shrink-0 rounded-2xl px-4 py-3 text-[13px] font-bold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 sm:px-5"
                style={{ background: C.black }}
              >
                {couponLoading ? 'Checking…' : 'Apply'}
              </button>
            </div>
            {couponError && (
              <p className="mt-2 text-[11.5px] font-medium" role="alert" style={{ color: '#DC2626' }}>
                {couponError}
              </p>
            )}
          </div>
        )
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <CheckCircle weight="fill" className="mt-0.5 h-4 w-4 shrink-0" style={{ color: '#059669' }} />
            <div>
              <p className="text-[13px] font-semibold" style={{ color: C.ink }}>
                <span className="font-mono uppercase">{appliedCoupon.code}</span> applied
              </p>
              <p className="text-[11.5px]" style={{ color: C.inkSoft }}>
                New price:{' '}
                <strong style={{ color: C.ink }}>
                  {appliedCoupon.finalAmountRupeesNumeric === 0
                    ? 'FREE'
                    : `₹${appliedCoupon.finalAmountRupeesNumeric}`}
                </strong>{' '}
                ({appliedCoupon.discountReason})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRemove}
            className="shrink-0 text-[11.5px] font-semibold underline-offset-2 transition-colors hover:underline"
            style={{ color: C.inkSoft }}
          >
            Remove
          </button>
        </div>
      )}
    </div>
  );
}

// ── Payment method strip ─────────────────────────────────────────────────────
function PaymentMethods() {
  return (
    <div
      className="mt-6 rounded-2xl p-4"
      style={{ background: C.whisper, border: `1px solid ${C.line}` }}
    >
      <p
        className="mb-3 text-center text-[11px] font-bold uppercase tracking-[0.16em]"
        style={{ color: C.inkMuted }}
      >
        100% Secure &amp; Safe Payments
      </p>
      <PaymentLogos size="full" />
    </div>
  );
}

// ── Spinner ──────────────────────────────────────────────────────────────────
function Spinner() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 1-10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

// ── Footer strip ─────────────────────────────────────────────────────────────
function FooterStrip() {
  return (
    <footer style={{ background: 'white', borderTop: `1px solid ${C.line}` }}>
      <div className="mx-auto max-w-6xl px-5 py-6 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3 text-[11.5px]" style={{ color: C.inkMuted }}>
          <span>© 2026 TrainerGoesOnline. All rights reserved.</span>
          <div className="flex items-center gap-3">
            <a href="#" className="hover:underline">Privacy Policy</a>
            <span>·</span>
            <a href="#" className="hover:underline">Terms and Conditions</a>
          </div>
        </div>
      </div>
    </footer>
  );
}

// Suppress unused import (Lightning kept for future use without breaking lint).
void Lightning;
