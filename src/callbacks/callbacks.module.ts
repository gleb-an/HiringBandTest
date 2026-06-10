import { Module } from '@nestjs/common';
import { CallbackService } from './callback.service';
import { WebhookController } from './webhook.controller';

@Module({
  controllers: [WebhookController],
  providers: [CallbackService],
  exports: [CallbackService],
})
export class CallbacksModule {}
