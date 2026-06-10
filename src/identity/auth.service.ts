import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../prisma/prisma.service';

export interface LoginResult {
  accessToken: string;
  expiresAt: string;
}

export interface JwtPayload {
  sub: string;
  brandId: string;
  jti: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  private get ttlSeconds(): number {
    const v = Number(process.env.JWT_EXPIRES_IN);
    return Number.isFinite(v) && v > 0 ? v : 3600;
  }

  async register(email: string, password: string, brandId: string): Promise<{ userId: string }> {
    const passwordHash = await argon2.hash(password);
    try {
      const user = await this.prisma.user.create({
        data: { email: email.toLowerCase(), passwordHash, brandId },
        select: { id: true },
      });
      return { userId: user.id };
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        throw new ConflictException({
          code: 'USER_ALREADY_EXISTS',
          message: 'A user with this email already exists for this brand',
        });
      }
      throw err;
    }
  }

  async login(email: string, password: string, brandId: string): Promise<LoginResult> {
    const user = await this.prisma.user.findUnique({
      where: { brandId_email: { brandId, email: email.toLowerCase() } },
    });
    if (!user) {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    }
    const ok = await argon2.verify(user.passwordHash, password);
    if (!ok) {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    }

    const jti = uuidv4();
    const expiresAt = new Date(Date.now() + this.ttlSeconds * 1000);
    await this.prisma.session.create({
      data: { jti, userId: user.id, brandId: user.brandId, expiresAt },
    });
    const payload: JwtPayload = { sub: user.id, brandId: user.brandId, jti };
    const accessToken = await this.jwt.signAsync(payload, { expiresIn: this.ttlSeconds });
    return { accessToken, expiresAt: expiresAt.toISOString() };
  }
}
