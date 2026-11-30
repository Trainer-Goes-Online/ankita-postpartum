/**
 * Checkout order bumps (single source of truth).
 *
 * Two optional add-ons sit on top of the base challenge:
 *   - recording → ₹500  — lifetime recordings of all 5 live sessions
 *   - call      → ₹1,500 — private one-on-one call
 *
 * The selected combination maps to an `order_type`, which is:
 *   - sent to Pabbly as `order_type` (webhook + free-order routes)
 *   - packed into Razorpay notes as `ot` by create-order
 *   - used to route the buyer to one of four thank-you pages
 *
 * Env (all optional, defaults shown):
 *   NEXT_PUBLIC_BUMP_RECORDING_PRICE_RUPEES=500
 *   NEXT_PUBLIC_BUMP_CALL_PRICE_RUPEES=1500
 *   NEXT_PUBLIC_RECORDING_WHATSAPP_URL=https://chat.whatsapp.com/...   # recordings group
 *   NEXT_PUBLIC_CALL_BOOKING_URL=https://calendly.com/...             # private call booking
 */

function parsePriceEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const BUMP_PRICES = {
  recording: parsePriceEnv(process.env.NEXT_PUBLIC_BUMP_RECORDING_PRICE_RUPEES, 500),
  call: parsePriceEnv(process.env.NEXT_PUBLIC_BUMP_CALL_PRICE_RUPEES, 1500),
} as const;

export const RECORDING_WHATSAPP_URL =
  process.env.NEXT_PUBLIC_RECORDING_WHATSAPP_URL?.trim() || '#';
export const CALL_BOOKING_URL = process.env.NEXT_PUBLIC_CALL_BOOKING_URL?.trim() || '#';

export type BumpSelection = { recording: boolean; call: boolean };

export const ORDER_TYPES = [
  'challenge_only',
  'challenge_recording',
  'challenge_call',
  'challenge_recording_call',
] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

export function getOrderType(b: BumpSelection): OrderType {
  if (b.recording && b.call) return 'challenge_recording_call';
  if (b.recording) return 'challenge_recording';
  if (b.call) return 'challenge_call';
  return 'challenge_only';
}

export function bumpsFromOrderType(t: OrderType): BumpSelection {
  return {
    recording: t === 'challenge_recording' || t === 'challenge_recording_call',
    call: t === 'challenge_call' || t === 'challenge_recording_call',
  };
}

/** Coerce an untrusted value (request body / Razorpay notes) to an OrderType. */
export function parseOrderType(v: unknown): OrderType {
  return (ORDER_TYPES as readonly string[]).includes(String(v))
    ? (v as OrderType)
    : 'challenge_only';
}

/** Coerce an untrusted request-body value to a BumpSelection. */
export function parseBumps(v: unknown): BumpSelection {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { recording: o.recording === true, call: o.call === true };
}

export function bumpsTotalRupees(b: BumpSelection): number {
  return (b.recording ? BUMP_PRICES.recording : 0) + (b.call ? BUMP_PRICES.call : 0);
}

export const THANK_YOU_PATHS: Record<OrderType, string> = {
  challenge_only: '/thank-you',
  challenge_recording: '/thank-you-recording',
  challenge_call: '/thank-you-call',
  challenge_recording_call: '/thank-you-recording-call',
};
