import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CallbackService } from './callback.service';
import { GspWebhookGuard, PspWebhookGuard, WebhookRequest } from './webhook-auth.guard';

function resolveIdempotencyKey(
  headerKey: string | undefined,
  body: Record<string, unknown>,
): string {
  if (headerKey && headerKey.trim().length > 0) return headerKey.trim();
  const eventId = body['event_id'];
  if (typeof eventId === 'string' && eventId.length > 0) return eventId;
  throw new BadRequestException({
    code: 'IDEMPOTENCY_KEY_REQUIRED',
    message: 'Provide Idempotency-Key header or event_id in payload',
  });
}

@ApiTags('callbacks')
@Controller('webhooks')
export class WebhookController {
  constructor(private readonly callbacks: CallbackService) {}

  @Post('psp/:provider')
  @UseGuards(PspWebhookGuard)
  async psp(
    @Param('provider') provider: string,
    @Body() body: Record<string, unknown>,
    @Headers('idempotency-key') idempotencyHeader: string | undefined,
    @Req() req: WebhookRequest,
    @Res() res: Response,
  ): Promise<void> {
    const key = resolveIdempotencyKey(idempotencyHeader, body ?? {});
    const result = await this.callbacks.persist({
      brandId: req.webhookBrandId!,
      source: 'psp',
      provider,
      idempotencyKey: key,
      payload: body ?? {},
      headers: pickHeaders(req.headers),
    });
    res.status(result.status).json(result.body);
  }

  @Post('gsp/:provider')
  @UseGuards(GspWebhookGuard)
  async gsp(
    @Param('provider') provider: string,
    @Body() body: Record<string, unknown>,
    @Headers('idempotency-key') idempotencyHeader: string | undefined,
    @Req() req: WebhookRequest,
    @Res() res: Response,
  ): Promise<void> {
    const key = resolveIdempotencyKey(idempotencyHeader, body ?? {});
    const result = await this.callbacks.persist({
      brandId: req.webhookBrandId!,
      source: 'gsp',
      provider,
      idempotencyKey: key,
      payload: body ?? {},
      headers: pickHeaders(req.headers),
    });
    res.status(result.status).json(result.body);
  }
}

function pickHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string | string[] | undefined> {
  const allowed = ['x-brand-id', 'x-signature', 'idempotency-key', 'content-type', 'user-agent', 'x-request-id'];
  const out: Record<string, string | string[] | undefined> = {};
  for (const k of allowed) {
    if (headers[k] !== undefined) out[k] = headers[k];
  }
  return out;
}
