import { NextRequest, NextResponse } from 'next/server';
import Razorpay from 'razorpay';
import crypto from 'crypto';
import { CHECKOUT_CONFIG } from '@/lib/checkout-config';
import { validateCoupon, type CouponResult } from '@/lib/coupons';
import {
  ATTR_COOKIE,
  packJsonNote,
  readAttrCookie,
  resolveAttribution,
  truncateNote,
  type AttrLike,
} from '@/lib/attribution';
import { bumpsTotalRupees, getOrderType, parseBumps, type OrderType } from '@/lib/order-bumps';

let razorpay: Razorpay | null = null;

if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
  razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
  });
}

/**
 * For 100%-off coupons we can't create a Razorpay order (₹0 is below
 * Razorpay's minimum). Instead we mint a server-signed free-order token.
 * /api/checkout/free-order recomputes this HMAC to confirm the free order
 * is legitimate. Signing key is RAZORPAY_KEY_SECRET (server-only).
 */
function signFreeOrder(orderId: string, couponCode: string, orderType: OrderType): string {
  return crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
    .update(`${orderId}|${couponCode}|free|${orderType}`)
    .digest('hex');
}

// Canonical checkout URL — no query string. Real URLs routinely blow past
// 256 chars because of ?utm_*&fbclid=… params, and the query-string data
// is already preserved in the `utm` + `clid` notes. Meta CAPI's
// `event_source_url` is a metadata field (not a matching signal) — no
// EMQ hit from canonicalizing.
const CANONICAL_CHECKOUT_URL = 'https://bodyworx.in/checkout';

type CustomerBody = {
  firstName: string;
  lastName: string;
  email: string;
  city: string;
  phone: string;
  countryCode: string;
  dialCode: string;
  occupation?: string;
};

type UtmBody = {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
  id?: string;
};

export async function POST(req: NextRequest) {
  try {
    if (!razorpay || !process.env.RAZORPAY_KEY_SECRET) {
      console.error('[create-order] Razorpay not configured — missing environment variables');
      return NextResponse.json(
        { error: 'Payment system not configured. Please contact support.' },
        { status: 500 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawCoupon: string = typeof body.couponCode === 'string' ? body.couponCode : '';
    const customer: CustomerBody | undefined = body.customer;
    const utm: UtmBody | undefined = body.utm;
    const fbclidFromBody: string = typeof body.fbclid === 'string' ? body.fbclid : '';

    // Order bumps — prices are server-authoritative (lib/order-bumps.ts);
    // the client only says which add-ons were ticked.
    const bumps = parseBumps(body.bumps);
    const orderType = getOrderType(bumps);
    const bumpsPaise = bumpsTotalRupees(bumps) * 100;

    let basePaise: number = CHECKOUT_CONFIG.amountPaise;
    const currency: string = CHECKOUT_CONFIG.currency;
    let coupon: CouponResult | null = null;

    if (rawCoupon.trim()) {
      coupon = validateCoupon(rawCoupon);
      if (coupon.ok) {
        basePaise = coupon.finalAmountPaise;
      }
    }

    // ── Free-order branch ──────────────────────────────────────────────────
    // Razorpay rejects ₹0 orders. When a coupon makes the order free, we
    // bypass Razorpay entirely and return a signed token. The CheckoutForm
    // skips the Razorpay modal and calls /api/checkout/free-order.
    // The 100%-off QA coupon covers the add-ons too, so every order_type
    // (and its thank-you page) can be tested without paying.
    if (coupon && coupon.ok && coupon.finalAmountPaise === 0) {
      const freeOrderId = `free_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
      const freeOrderToken = signFreeOrder(freeOrderId, coupon.code, orderType);
      return NextResponse.json({
        orderId: freeOrderId,
        amount: 0,
        currency,
        keyId: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        coupon,
        orderType,
        freeOrder: true,
        freeOrderToken,
      });
    }

    const amount = basePaise + bumpsPaise;

    // ── Standard paid-order branch — pack notes for the webhook ────────────
    // L2 — cookie (bw_attr) is the PRIMARY attribution source. Client body
    // (from legacy bodyworx_utm + bw_fbclid cookies) is a SUPPLEMENT.
    // Referrer + _fbc are fallbacks. See lib/attribution.ts.
    const fbcCookie = req.cookies.get('_fbc')?.value;
    const fbpCookie = req.cookies.get('_fbp')?.value;
    const bwUid = req.cookies.get('bw_uid')?.value;
    const clientIp =
      req.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
      req.headers.get('x-real-ip') ??
      '';
    const clientUserAgent = req.headers.get('user-agent') ?? '';
    const referrerHeader = req.headers.get('referer') ?? '';

    const cookieAttr = readAttrCookie(req.cookies.get(ATTR_COOKIE)?.value);
    const bodyAttr: AttrLike = {
      source:   utm?.source   ?? '',
      medium:   utm?.medium   ?? '',
      campaign: utm?.campaign ?? '',
      content:  utm?.content  ?? '',
      term:     utm?.term     ?? '',
      id:       utm?.id       ?? '',
      fbclid:   fbclidFromBody,
    };

    const resolved = resolveAttribution({
      cookieAttr,
      bodyAttr,
      referrer: referrerHeader,
      landingUrl: cookieAttr.landing_url ?? '',
      fbc: fbcCookie ?? '',
    });

    // L4 — reconstruct _fbc from fbclid + click ts when the browser
    // cookie is empty (Pixel blocked, iOS ITP, in-app browser race).
    // Meta accepts this format verbatim; huge win for paid-social EMQ.
    const fbc =
      fbcCookie && fbcCookie.length > 0
        ? fbcCookie
        : resolved.fbclid
          ? `fb.1.${resolved.fbclidTs}.${resolved.fbclid}`
          : '';

    if (resolved.utmSource === 'none') {
      console.error('[create-order] ATTRIBUTION MISSING — no utm from cookie/body/referrer');
    }

    // L5 — JSON-safe packing. Replaces `truncate(JSON.stringify(...))` which
    // silently wiped the whole blob when a long campaign name pushed it
    // past 256 chars.
    const custNote = packJsonNote({
      fn: customer?.firstName ?? '',
      ln: customer?.lastName  ?? '',
      em: customer?.email     ?? '',
      ph: customer?.phone     ?? '',
      ct: customer?.city      ?? '',
      co: customer?.countryCode ?? '',
      dl: customer?.dialCode  ?? '',
      oc: customer?.occupation ?? '',
    });
    const utmNote = packJsonNote({
      s: resolved.utm.source,
      m: resolved.utm.medium,
      c: resolved.utm.campaign,
      n: resolved.utm.content,
      t: resolved.utm.term,
      i: resolved.utm.id,
    });

    // 15 note keys — Razorpay's hard limit. `ot` (order_type) took the
    // last spare slot; any new field must be folded into an existing
    // JSON-packed note (e.g. `cust`) rather than added as a new key.
    const notes: Record<string, string> = {
      kind: 'client_postnatal',
      cust: custNote,
      utm:  utmNote,
      clid: truncateNote(resolved.fbclid),
      ts:   truncateNote(String(resolved.fbclidTs || '')),
      rf:   truncateNote(resolved.referrer),
      lu:   truncateNote(resolved.landingUrl),
      fbc:  truncateNote(fbc),
      fbp:  truncateNote(fbpCookie),
      ip:   truncateNote(clientIp, 45),
      ua:   truncateNote(clientUserAgent),
      esu:  CANONICAL_CHECKOUT_URL,
      cpn:  truncateNote(coupon?.ok ? coupon.code : ''),
      uid:  truncateNote(bwUid, 64),
      ot:   orderType,
    };

    const order = await razorpay.orders.create({
      amount,
      currency,
      receipt: `receipt_${Date.now()}`,
      notes,
    });

    return NextResponse.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
      coupon,
      orderType,
      freeOrder: false,
    });
  } catch (error) {
    console.error('[create-order]', error);
    return NextResponse.json(
      { error: 'Failed to create order. Please try again.' },
      { status: 500 }
    );
  }
}
