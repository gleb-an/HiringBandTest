import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.service';
import { JwtPayload } from './auth.service';

export interface AuthenticatedUser {
  userId: string;
  brandId: string;
  sessionId: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: process.env.JWT_SECRET ?? 'change-me-in-prod',
    });
  }

  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    if (!payload?.sub || !payload?.jti || !payload?.brandId) {
      throw new UnauthorizedException({ code: 'INVALID_TOKEN', message: 'Malformed token' });
    }
    const session = await this.prisma.session.findUnique({ where: { jti: payload.jti } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      throw new UnauthorizedException({ code: 'SESSION_INVALID', message: 'Session is revoked or expired' });
    }
    if (session.userId !== payload.sub || session.brandId !== payload.brandId) {
      throw new UnauthorizedException({ code: 'SESSION_MISMATCH', message: 'Session does not match token' });
    }
    return { userId: session.userId, brandId: session.brandId, sessionId: session.id };
  }
}
