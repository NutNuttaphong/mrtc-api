import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService, hashOtpCode } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';

describe('AuthService (Security Hardening)', () => {
  let service: AuthService;
  let prisma: jest.Mocked<any>;

  beforeEach(() => {
    prisma = {
      user: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
      otpCode: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
      auditLog: { create: jest.fn() },
    };

    const jwtService = { sign: jest.fn().mockReturnValue('mock-jwt') } as unknown as JwtService;
    const otpProvider = { sendOtp: jest.fn().mockResolvedValue({ refCode: 'REF001', provider: 'SANDBOX' }) };
    const thaiDProvider = { verifyAuthorizationCode: jest.fn() };

    service = new AuthService(
      prisma as unknown as PrismaService,
      jwtService,
      otpProvider,
      thaiDProvider,
    );
  });

  it('rejects registration with invalid MOD 11 Thai Citizen ID', async () => {
    await expect(
      service.register({
        citizenId: '1100501234568', // invalid checksum (valid is 7)
        username: 'user_mod11',
        password: 'Password@123',
        prefix: 'นาย',
        firstName: 'ทดสอบ',
        lastName: 'ระบบ',
        email: 'test@example.com',
        phone: '0812345678',
        pdpaAccepted: true,
        otpCode: '123456',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('stores OTP codes hashed (HMAC-SHA256) rather than plaintext in database', async () => {
    prisma.otpCode.updateMany.mockResolvedValue({});
    prisma.otpCode.create.mockResolvedValue({});

    await service.requestOtp({ target: '0812345678', purpose: 'REGISTER' });

    const createdData = prisma.otpCode.create.mock.calls[0][0].data;
    expect(createdData.code).toMatch(/^[a-f0-9]{64}$/);
  });

  it('enforces OTP one-time use by querying verified=false and locks out after 5 wrong attempts', async () => {
    prisma.otpCode.findFirst.mockResolvedValue({
      id: 'otp1',
      code: hashOtpCode('0812345678', 'REGISTER', '999999'),
      refCode: 'ABC123',
      attempts: 4,
      verified: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    prisma.otpCode.update.mockResolvedValue({});

    await expect(
      service.verifyOtp({ target: '0812345678', purpose: 'REGISTER', code: '111111' }),
    ).rejects.toThrow(BadRequestException);

    // Must query with verified: false to block OTP replay
    expect(prisma.otpCode.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ verified: false }),
      }),
    );
    // On 5th failure, locks OTP by setting verified: true
    expect(prisma.otpCode.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ attempts: 5, verified: true }),
      }),
    );
  });

  it('locks account for 15 minutes after 5 consecutive failed logins and blocks locked accounts', async () => {
    const hash = await bcrypt.hash('Correct@123', 10);
    prisma.user.findFirst.mockResolvedValue({
      id: 'u1',
      username: 'trainee01',
      passwordHash: hash,
      failedLoginAttempts: 4,
      lockedUntil: null,
    });
    prisma.user.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});

    await expect(
      service.login({ identifier: 'trainee01', password: 'WrongPassword' }, { ipAddress: '127.0.0.1' }),
    ).rejects.toThrow(UnauthorizedException);

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u1' },
        data: expect.objectContaining({ failedLoginAttempts: 0, lockedUntil: expect.any(Date) }),
      }),
    );
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'LOGIN_LOCKED', ipAddress: '127.0.0.1' }),
      }),
    );

    // Subsequent attempt while locked must reject immediately
    prisma.user.findFirst.mockResolvedValue({
      id: 'u1',
      username: 'trainee01',
      passwordHash: hash,
      failedLoginAttempts: 0,
      lockedUntil: new Date(Date.now() + 10 * 60_000),
    });

    await expect(
      service.login({ identifier: 'trainee01', password: 'Correct@123' }),
    ).rejects.toThrow(/ถูกล็อกชั่วคราว/);
  });

  it('increments tokenVersion on logout to revoke existing JWTs server-side', async () => {
    prisma.user.update.mockResolvedValue({});
    prisma.auditLog.create.mockResolvedValue({});

    await service.logout('u1', { ipAddress: '10.0.0.1', userAgent: 'Jest' });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { tokenVersion: { increment: 1 } },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'LOGOUT', ipAddress: '10.0.0.1' }),
      }),
    );
  });
});
