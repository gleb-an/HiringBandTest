import { createHmac, timingSafeEqual } from 'crypto';

export function computeHmacSha256(secret: string, body: Buffer | string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (ab.length === 0 || ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function verifyHmacSha256(secret: string, body: Buffer | string, signatureHex: string): boolean {
  const expected = computeHmacSha256(secret, body);
  return safeEqualHex(expected, signatureHex);
}
