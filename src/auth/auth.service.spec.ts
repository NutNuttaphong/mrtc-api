import { BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';
import { PrismaService } from '../prisma/prisma.service';

describe('AuthService (Security Hardening)', () => {
  let service: AuthService;
  let prisma: jest.Mocked<any>;

  beforeEach(() => {
    prisma = {
      user: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
      otpCode: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
      auditLog: { create: jest.fn() },
    };

    const jwtService = { sign: jest.fn().mockReturnValue('mock-jwt') } as unknown as JwtService;
    const otpProvider = { sendOtp: jest.fn() };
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

  it('enforces OTP one-time use by querying verified=false and locks out after 5 wrong attempts', async () => {
    prisma.otpCode.findFirst.mockResolvedValue({
      id: 'otp1',
      code: '999999',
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
});
