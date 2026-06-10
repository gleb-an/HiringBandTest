import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WebhookSource } from './webhook-auth.guard';

export interface PersistArgs {
  brandId: string;
  source: WebhookSource;
  provider: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
}

export interface PersistResult {
  status: number;
  body: { eventId: string; replayed: boolean };
}

@Injectable()
export class CallbackService {
  private readonly logger = new Logger(CallbackService.name);

  constructor(private readonly prisma: PrismaService) {}

  async persist(args: PersistArgs): Promise<PersistResult> {
    const scope = `${args.source}:${args.provider}`;
    const eventType = typeof args.payload['event_type'] === 'string'
      ? (args.payload['event_type'] as string)
      : undefined;

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const event = await tx.rawEvent.create({
          data: {
            brandId: args.brandId,
            source: args.source,
            provider: args.provider,
            eventType,
            payload: args.payload as Prisma.InputJsonValue,
            headers: args.headers as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });

        const responseBody = { eventId: event.id, replayed: false };
        await tx.idempotencyKey.create({
          data: {
            brandId: args.brandId,
            scope,
            key: args.idempotencyKey,
            rawEventId: event.id,
            responseCode: 202,
            responseBody: responseBody as Prisma.InputJsonValue,
          },
        });

        return responseBody;
      });

      return { status: 202, body: result };
    } catch (err) {
      // Unique violation on (brandId, scope, key) = replay. Return stored response.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const existing = await this.prisma.idempotencyKey.findUnique({
          where: { brandId_scope_key: { brandId: args.brandId, scope, key: args.idempotencyKey } },
        });
        if (existing) {
          const body = existing.responseBody as Prisma.JsonObject as unknown as { eventId: string };
          this.logger.log({ brandId: args.brandId, scope, key: args.idempotencyKey }, 'Replay detected');
          return {
            status: existing.responseCode,
            body: { eventId: body.eventId, replayed: true },
          };
        }
      }
      throw err;
    }
  }
}
