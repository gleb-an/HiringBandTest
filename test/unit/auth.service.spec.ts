import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { AuthService } from '../../src/identity/auth.service';

type PrismaMock = {
  user: { create: jest.Mock; findUnique: jest.Mock };
  session: { create: jest.Mock };
};

function makePrismaMock(): PrismaMock {
  return {
    user: { create: jest.fn(), findUnique: jest.fn() },
    session: { create: jest.fn() },
  };
}

describe('AuthService', () => {
  let prisma: PrismaMock;
  let jwt: jest.Mocked<JwtService>;
  let service: AuthService;

  beforeEach(() => {
    prisma = makePrismaMock();
    jwt = { signAsync: jest.fn().mockResolvedValue('signed.jwt.token') } as unknown as jest.Mocked<JwtService>;
    service = new AuthService(prisma as never, jwt);
    process.env.JWT_EXPIRES_IN = '3600';
  });

  describe('register', () => {
    it('hashes the password and persists the user lower-cased', async () => {
      prisma.user.create.mockResolvedValue({ id: 'user-1' });
      const result = await service.register('Alice@Example.com', 'pw-correct-horse', 'brandA');

      expect(result).toEqual({ userId: 'user-1' });
      expect(prisma.user.create).toHaveBeenCalledTimes(1);
      const args = prisma.user.create.mock.calls[0][0];
      expect(args.data.email).toBe('alice@example.com');
      expect(args.data.brandId).toBe('brandA');
      expect(args.data.passwordHash).not.toBe('pw-correct-horse');
      await expect(argon2.verify(args.data.passwordHash, 'pw-correct-horse')).resolves.toBe(true);
    });

    it('maps Prisma P2002 unique violation to a 409 ConflictException', async () => {
      const err = Object.assign(new Error('unique'), { code: 'P2002' });
      prisma.user.create.mockRejectedValue(err);
      await expect(service.register('a@x.com', 'pw-12345678', 'brandA')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('login', () => {
    it('issues a token and a session row on valid credentials', async () => {
      const hash = await argon2.hash('pw-12345678');
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        brandId: 'brandA',
        passwordHash: hash,
      });
      prisma.session.create.mockResolvedValue({});

      const result = await service.login('a@x.com', 'pw-12345678', 'brandA');

      expect(result.accessToken).toBe('signed.jwt.token');
      expect(new Date(result.expiresAt).getTime()).toBeGreaterThan(Date.now());

      expect(prisma.session.create).toHaveBeenCalledTimes(1);
      const sessionArgs = prisma.session.create.mock.calls[0][0];
      expect(sessionArgs.data.userId).toBe('user-1');
      expect(sessionArgs.data.brandId).toBe('brandA');
      expect(typeof sessionArgs.data.jti).toBe('string');

      expect(jwt.signAsync).toHaveBeenCalledTimes(1);
      const [payload] = jwt.signAsync.mock.calls[0];
      expect(payload).toMatchObject({ sub: 'user-1', brandId: 'brandA' });
      expect((payload as { jti: string }).jti).toBe(sessionArgs.data.jti);
    });

    it('throws 401 when no user matches the (brandId, email) tuple', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.login('a@x.com', 'pw-12345678', 'brandA')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.session.create).not.toHaveBeenCalled();
    });

    it('throws 401 on wrong password (no session created)', async () => {
      const hash = await argon2.hash('the-real-password');
      prisma.user.findUnique.mockResolvedValue({
        id: 'user-1',
        brandId: 'brandA',
        passwordHash: hash,
      });
      await expect(service.login('a@x.com', 'wrong-password', 'brandA')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(prisma.session.create).not.toHaveBeenCalled();
    });
  });
});
