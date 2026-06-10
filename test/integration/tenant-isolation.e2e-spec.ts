import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { computeHmacSha256 } from '../../src/common/hmac';
import { PrismaService } from '../../src/prisma/prisma.service';
import { buildTestApp } from './test-app';

describe('Tenant isolation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    const built = await buildTestApp();
    app = built.app;
    prisma = built.prisma;
  });

  afterAll(async () => {
    await app.close();
  });

  async function registerAndLogin(email: string, brandId: string): Promise<string> {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'pw-12345678', brandId })
      .expect(201);
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'pw-12345678', brandId })
      .expect(200);
    return res.body.accessToken;
  }

  it('allows same email across different brands without collision', async () => {
    const tokenA = await registerAndLogin('shared@example.com', 'brandA');
    const tokenB = await registerAndLogin('shared@example.com', 'brandB');

    const meA = await request(app.getHttpServer())
      .get('/profile/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(meA.body.brandId).toBe('brandA');

    const meB = await request(app.getHttpServer())
      .get('/profile/me')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(200);
    expect(meB.body.brandId).toBe('brandB');

    expect(meA.body.id).not.toBe(meB.body.id);
  });

  it('rejects a forged token whose brandId does not match the stored session', async () => {
    const tokenA = await registerAndLogin('forge@example.com', 'brandA');
    // Decode the JTI from the legit token, then re-sign with a different brandId.
    const jwt = app.get(JwtService);
    const decoded = jwt.decode(tokenA) as { sub: string; jti: string };
    const tampered = await jwt.signAsync(
      { sub: decoded.sub, jti: decoded.jti, brandId: 'brandB' },
      { secret: process.env.JWT_SECRET, expiresIn: 3600 },
    );

    const res = await request(app.getHttpServer())
      .get('/profile/me')
      .set('Authorization', `Bearer ${tampered}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_MISMATCH');
  });

  it('keeps PSP webhook events scoped to the brand that sent them', async () => {
    const payload = { event_type: 'payment.captured', amount: 500 };
    const raw = JSON.stringify(payload);

    const sigA = computeHmacSha256('psp-A', raw);
    await request(app.getHttpServer())
      .post('/webhooks/psp/stripe')
      .set('Content-Type', 'application/json')
      .set('X-Brand-Id', 'brandA')
      .set('X-Signature', sigA)
      .set('Idempotency-Key', 'iso-A-1')
      .send(raw)
      .expect(202);

    const sigB = computeHmacSha256('psp-B', raw);
    await request(app.getHttpServer())
      .post('/webhooks/psp/stripe')
      .set('Content-Type', 'application/json')
      .set('X-Brand-Id', 'brandB')
      .set('X-Signature', sigB)
      .set('Idempotency-Key', 'iso-B-1')
      .send(raw)
      .expect(202);

    const aOnly = await prisma.rawEvent.findMany({ where: { brandId: 'brandA' } });
    const bOnly = await prisma.rawEvent.findMany({ where: { brandId: 'brandB' } });
    expect(aOnly.length).toBeGreaterThanOrEqual(1);
    expect(bOnly.length).toBeGreaterThanOrEqual(1);
    expect(aOnly.every((e) => e.brandId === 'brandA')).toBe(true);
    expect(bOnly.every((e) => e.brandId === 'brandB')).toBe(true);
  });

  it('rejects a brand A signature replayed against brand B', async () => {
    const payload = { event_type: 'payment.captured' };
    const raw = JSON.stringify(payload);
    const sigA = computeHmacSha256('psp-A', raw);

    const res = await request(app.getHttpServer())
      .post('/webhooks/psp/stripe')
      .set('Content-Type', 'application/json')
      .set('X-Brand-Id', 'brandB')
      .set('X-Signature', sigA)
      .set('Idempotency-Key', 'cross-brand-1')
      .send(raw);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SIGNATURE_INVALID');
  });
});
