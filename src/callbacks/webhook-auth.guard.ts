import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { verifyHmacSha256 } from '../common/hmac';

export type WebhookSource = 'psp' | 'gsp';

export interface WebhookRequest extends Request {
  rawBody?: Buffer;
  webhookBrandId?: string;
  webhookSource?: WebhookSource;
  webhookProvider?: string;
}

function secretFor(source: WebhookSource, brandId: string): string | undefined {
  const envKey = `${source.toUpperCase()}_SECRET_${brandId}`;
  return process.env[envKey];
}

function makeGuard(source: WebhookSource) {
  @Injectable()
  class WebhookAuthGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
      const req = context.switchToHttp().getRequest<WebhookRequest>();
      const brandId = req.header('x-brand-id');
      const signature = req.header('x-signature');
      const provider = (req.params as { provider?: string }).provider;

      if (!brandId) {
        throw new UnauthorizedException({ code: 'BRAND_REQUIRED', message: 'Missing X-Brand-Id header' });
      }
      if (!signature) {
        throw new UnauthorizedException({ code: 'SIGNATURE_REQUIRED', message: 'Missing X-Signature header' });
      }
      if (!provider) {
        throw new UnauthorizedException({ code: 'PROVIDER_REQUIRED', message: 'Missing provider path parameter' });
      }

      const secret = secretFor(source, brandId);
      if (!secret) {
        throw new UnauthorizedException({ code: 'BRAND_NOT_CONFIGURED', message: 'Unknown brand or missing secret' });
      }

      const body = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
      if (!verifyHmacSha256(secret, body, signature)) {
        throw new UnauthorizedException({ code: 'SIGNATURE_INVALID', message: 'Signature verification failed' });
      }

      req.webhookBrandId = brandId;
      req.webhookSource = source;
      req.webhookProvider = provider;
      return true;
    }
  }
  return WebhookAuthGuard;
}

export const PspWebhookGuard = makeGuard('psp');
export const GspWebhookGuard = makeGuard('gsp');
