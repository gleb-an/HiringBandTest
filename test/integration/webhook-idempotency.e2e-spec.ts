import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { computeHmacSha256 } from '../../src/common/hmac';
import { PrismaService } from '../../src/prisma/prisma.service';
import { buildTestApp } from './test-app';

describe('Webhook idempotency (e2e)', () => {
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

  function sign(secret: string, body: object): { raw: string; sig: string } {
    const raw = JSON.stringify(body);
    return { raw, sig: computeHmacSha256(secret, raw) };
  }

  it('persists one RawEvent across repeated callbacks with the same Idempotency-Key', async () => {
    const payload = { event_type: 'payment.captured', amount: 1000, currency: 'USD' };
    const { raw, sig } = sign('psp-A', payload);

    const first = await request(app.getHttpServer())
      .post('/webhooks/psp/stripe')
      .set('Content-Type', 'application/json')
      .set('X-Brand-Id', 'brandA')
      .set('X-Signature', sig)
      .set('Idempotency-Key', 'evt_1')
      .send(raw);

    expect(first.status).toBe(202);
    expect(first.body.eventId).toBeDefined();
    expect(first.body.replayed).toBe(false);
    const firstEventId = first.body.eventId;

    const second = await request(app.getHttpServer())
      .post('/webhooks/psp/stripe')
      .set('Content-Type', 'application/json')
      .set('X-Brand-Id', 'brandA')
      .set('X-Signature', sig)
      .set('Idempotency-Key', 'evt_1')
      .send(raw);

    expect(second.status).toBe(202);
    expect(second.body.eventId).toBe(firstEventId);
    expect(second.body.replayed).toBe(true);

    const eventCount = await prisma.rawEvent.count({
      where: { brandId: 'brandA', source: 'psp', provider: 'stripe' },
    });
    expect(eventCount).toBe(1);
  });

  it('falls back to payload event_id when Idempotency-Key header is omitted', async () => {
    const payload = { event_id: 'gsp-evt-42', event_type: 'game.settled' };
    const { raw, sig } = sign('gsp-A', payload);

    const first = await request(app.getHttpServer())
      .post('/webhooks/gsp/acme')
      .set('Content-Type', 'application/json')
      .set('X-Brand-Id', 'brandA')
      .set('X-Signature', sig)
      .send(raw);
    expect(first.status).toBe(202);
    expect(first.body.replayed).toBe(false);

    const second = await request(app.getHttpServer())
      .post('/webhooks/gsp/acme')
      .set('Content-Type', 'application/json')
      .set('X-Brand-Id', 'brandA')
      .set('X-Signature', sig)
      .send(raw);
    expect(second.status).toBe(202);
    expect(second.body.replayed).toBe(true);

    const count = await prisma.rawEvent.count({
      where: { brandId: 'brandA', source: 'gsp', provider: 'acme' },
    });
    expect(count).toBe(1);
  });

  it('rejects callbacks with a bad signature (401, no RawEvent inserted)', async () => {
    const payload = { event_type: 'payment.refunded' };
    const raw = JSON.stringify(payload);

    const before = await prisma.rawEvent.count();
    const res = await request(app.getHttpServer())
      .post('/webhooks/psp/stripe')
      .set('Content-Type', 'application/json')
      .set('X-Brand-Id', 'brandA')
      .set('X-Signature', 'deadbeef')
      .set('Idempotency-Key', 'evt_bad')
      .send(raw);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SIGNATURE_INVALID');
    const after = await prisma.rawEvent.count();
    expect(after).toBe(before);
  });

  it('requires an idempotency key when neither header nor event_id is provided', async () => {
    const payload = { something: 'else' };
    const { raw, sig } = sign('psp-A', payload);
    const res = await request(app.getHttpServer())
      .post('/webhooks/psp/stripe')
      .set('Content-Type', 'application/json')
      .set('X-Brand-Id', 'brandA')
      .set('X-Signature', sig)
      .send(raw);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
});
