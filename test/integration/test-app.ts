import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '../../src/app.module';
import { HttpExceptionFilter } from '../../src/common/http-exception.filter';
import { PrismaService } from '../../src/prisma/prisma.service';

export async function buildTestApp(): Promise<{ app: INestApplication; prisma: PrismaService }> {
  process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'test-secret';
  process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? '3600';
  process.env.PSP_SECRET_brandA = 'psp-A';
  process.env.PSP_SECRET_brandB = 'psp-B';
  process.env.GSP_SECRET_brandA = 'gsp-A';
  process.env.GSP_SECRET_brandB = 'gsp-B';

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({ rawBody: true });
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.init();

  const prisma = app.get(PrismaService);
  // Clean slate.
  await prisma.idempotencyKey.deleteMany({});
  await prisma.rawEvent.deleteMany({});
  await prisma.session.deleteMany({});
  await prisma.user.deleteMany({});

  return { app, prisma };
}
