import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { IOtpProvider, OTP_PROVIDER_TOKEN } from '../adapters/otp/otp.interface';
import { IThaiDProvider, THAID_PROVIDER_TOKEN } from '../adapters/thaid/thaid.interface';
import { isValidThaiCitizenId } from '../common/utils/citizen-id.util';
import {
  LoginDto,
  RegisterDto,
  RequestOtpDto,
  ResetPasswordDto,
  ThaiDLoginDto,
  VerifyOtpDto,
} from './dto/auth.dto';

const MAX_OTP_ATTEMPTS = 5;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    @Inject(OTP_PROVIDER_TOKEN) private readonly otpProvider: IOtpProvider,
    @Inject(THAID_PROVIDER_TOKEN) private readonly thaiDProvider: IThaiDProvider,
  ) {}

  async requestOtp(dto: RequestOtpDto) {
    const rawTarget = dto.target.trim();
    const normalizedTarget = rawTarget.includes('@') ? rawTarget.toLowerCase() : rawTarget;

    if (dto.purpose === 'RESET_PASSWORD') {
      const user = await this.prisma.user.findFirst({
        where: { OR: [{ phone: normalizedTarget }, { email: normalizedTarget }] },
      });
      if (!user) {
        // Generic response prevents account/phone enumeration (BUG-009)
        return {
          message: 'หากข้อมูลตรงกับบัญชีในระบบ ระบบได้ส่งรหัส OTP เรียบร้อยแล้ว (มีอายุ 5 นาที)',
          expiresInSeconds: 300,
        };
      }
    }

    // Invalidate any previous unused OTPs for the same target + purpose
    await this.prisma.otpCode.updateMany({
      where: { target: normalizedTarget, purpose: dto.purpose, verified: false },
      data: { verified: true },
    });

    const code = crypto.randomInt(100000, 999999).toString();
    const refCode = crypto.randomBytes(3).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

    await this.prisma.otpCode.create({
      data: {
        target: normalizedTarget,
        purpose: dto.purpose,
        code,
        refCode,
        expiresAt,
      },
    });

    const dispatch = await this.otpProvider.sendOtp({
      target: normalizedTarget,
      code,
      refCode,
      purpose: dto.purpose,
    });

    return {
      message: 'ส่งรหัส OTP เรียบร้อยแล้ว (มีอายุ 5 นาที)',
      refCode: dispatch.refCode,
      provider: dispatch.provider,
      expiresInSeconds: 300,
      ...(dispatch.devCode ? { devCode: dispatch.devCode } : {}),
    };
  }

  /**
   * Validates the latest unconsumed OTP with lockout protection against brute-force guessing.
   */
  private async consumeValidOtp(
    target: string,
    purpose: 'REGISTER' | 'RESET_PASSWORD',
    code: string,
    markConsumed: boolean,
  ) {
    const latestOtp = await this.prisma.otpCode.findFirst({
      where: {
        target,
        purpose,
        verified: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!latestOtp) {
      throw new BadRequestException('รหัส OTP ไม่ถูกต้อง ถูกใช้งานไปแล้ว หรือหมดอายุ กรุณาขอรหัสใหม่');
    }

    if (latestOtp.attempts >= MAX_OTP_ATTEMPTS) {
      await this.prisma.otpCode.update({
        where: { id: latestOtp.id },
        data: { verified: true },
      });
      throw new BadRequestException('กรอกรหัส OTP ผิดเกินจำนวนครั้งที่กำหนด กรุณาขอรหัส OTP ใหม่');
    }

    if (latestOtp.code !== code) {
      const nextAttempts = latestOtp.attempts + 1;
      await this.prisma.otpCode.update({
        where: { id: latestOtp.id },
        data: {
          attempts: nextAttempts,
          ...(nextAttempts >= MAX_OTP_ATTEMPTS ? { verified: true } : {}),
        },
      });
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - nextAttempts);
      throw new BadRequestException(
        remaining > 0
          ? `รหัส OTP ไม่ถูกต้อง (เหลือโอกาสกรอกอีก ${remaining} ครั้ง)`
          : 'กรอกรหัส OTP ผิดเกินจำนวนครั้งที่กำหนด กรุณาขอรหัส OTP ใหม่',
      );
    }

    if (markConsumed) {
      await this.prisma.otpCode.update({
        where: { id: latestOtp.id },
        data: { verified: true },
      });
    }

    return latestOtp;
  }

  async verifyOtp(dto: VerifyOtpDto) {
    const rawTarget = dto.target.trim();
    const normalizedTarget = rawTarget.includes('@') ? rawTarget.toLowerCase() : rawTarget;
    const otpRecord = await this.consumeValidOtp(normalizedTarget, dto.purpose, dto.code, false);
    return { verified: true, refCode: otpRecord.refCode };
  }

  async verifyThaiDPreview(dto: ThaiDLoginDto) {
    const profile = await this.thaiDProvider.verifyAuthorizationCode(dto.authCode);
    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ thaiDSubjectId: profile.subjectId }, { citizenId: profile.citizenId }] },
    });

    return {
      profile,
      isRegistered: Boolean(existing),
    };
  }

  async loginWithThaiD(dto: ThaiDLoginDto) {
    const profile = await this.thaiDProvider.verifyAuthorizationCode(dto.authCode);

    let user = await this.prisma.user.findFirst({
      where: { OR: [{ thaiDSubjectId: profile.subjectId }, { citizenId: profile.citizenId }] },
    });

    if (!user) {
      const randomSecret = crypto.randomBytes(16).toString('hex');
      const passwordHash = await bcrypt.hash(randomSecret, 10);
      user = await this.prisma.user.create({
        data: {
          citizenId: profile.citizenId,
          username: `thaid_${profile.citizenId.slice(-6)}`,
          passwordHash,
          prefix: profile.prefix,
          firstName: profile.firstName,
          lastName: profile.lastName,
          email: `thaid_${profile.citizenId.slice(-6)}@mrtc.sandbox.local`,
          phone: profile.phone ?? '0800000000',
          organization: 'ยืนยันตัวตนผ่าน ThaiD (DOPA Sandbox)',
          agencyType: 'GOVERNMENT',
          authMethod: 'THAID',
          thaiDSubjectId: profile.subjectId,
          phoneVerified: true,
          pdpaAcceptedAt: new Date(),
        },
      });
    }

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'LOGIN_THAID',
        entityType: 'USER',
        entityId: user.id,
        detail: `ThaiD Sandbox login (${dto.authCode})`,
      },
    });

    return this.buildAuthResponse(user);
  }

  async register(dto: RegisterDto) {
    if (!dto.pdpaAccepted) {
      throw new BadRequestException('กรุณายอมรับนโยบายคุ้มครองข้อมูลส่วนบุคคล (PDPA)');
    }

    const normalizedCitizenId = dto.citizenId.trim();
    const normalizedUsername = dto.username.trim();
    const normalizedEmail = dto.email.trim().toLowerCase();
    const normalizedPhone = dto.phone.trim();
    const normalizedThaiD = dto.thaiDSubjectId?.trim() || null;

    if (!isValidThaiCitizenId(normalizedCitizenId)) {
      throw new BadRequestException('เลขประจำตัวประชาชนไม่ถูกต้องตามหลักเกณฑ์กรมการปกครอง (MOD 11)');
    }

    const duplicateChecks: Array<Record<string, string>> = [
      { citizenId: normalizedCitizenId },
      { username: normalizedUsername },
      { email: normalizedEmail },
    ];
    if (normalizedThaiD) {
      duplicateChecks.push({ thaiDSubjectId: normalizedThaiD });
    }

    const duplicate = await this.prisma.user.findFirst({
      where: { OR: duplicateChecks },
    });

    if (duplicate) {
      if (duplicate.citizenId === normalizedCitizenId) {
        throw new ConflictException('เลขประจำตัวประชาชนนี้ถูกลงทะเบียนแล้ว');
      }
      if (duplicate.username === normalizedUsername) {
        throw new ConflictException('ชื่อผู้ใช้งาน (Username) นี้ถูกใช้แล้ว');
      }
      if (normalizedThaiD && duplicate.thaiDSubjectId === normalizedThaiD) {
        throw new ConflictException('บัญชี ThaiD นี้ถูกลงทะเบียนไว้ในระบบแล้ว');
      }
      throw new ConflictException('อีเมลนี้ถูกลงทะเบียนแล้ว');
    }

    // Validate & consume OTP (one-time use enforced!)
    await this.consumeValidOtp(normalizedPhone, 'REGISTER', dto.otpCode, true);

    const passwordHash = await bcrypt.hash(dto.password, 10);

    let user;
    try {
      user = await this.prisma.user.create({
        data: {
          citizenId: normalizedCitizenId,
          username: normalizedUsername,
          passwordHash,
          prefix: dto.prefix.trim(),
          firstName: dto.firstName.trim(),
          lastName: dto.lastName.trim(),
          email: normalizedEmail,
          phone: normalizedPhone,
          organization: dto.organization?.trim() || 'บุคคลทั่วไป / หน่วยงานภายนอก',
          agencyType: dto.agencyType || 'PRIVATE',
          authMethod: dto.authMethod || 'STANDARD',
          thaiDSubjectId: normalizedThaiD,
          phoneVerified: true,
          pdpaAcceptedAt: new Date(),
        },
      });
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === 'P2002') {
        throw new ConflictException('ข้อมูลผู้สมัครซ้ำกับบัญชีที่มีอยู่ในระบบแล้ว');
      }
      throw err;
    }

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'REGISTER',
        entityType: 'USER',
        entityId: user.id,
        detail: `User registered via ${user.authMethod}`,
      },
    });

    return this.buildAuthResponse(user);
  }

  async login(dto: LoginDto) {
    const identifier = dto.identifier.trim();
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { username: identifier },
          { email: identifier.toLowerCase() },
          { citizenId: identifier },
        ],
      },
    });

    if (!user) {
      throw new UnauthorizedException('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!isPasswordValid) {
      throw new UnauthorizedException('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
    }

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'LOGIN',
        entityType: 'USER',
        entityId: user.id,
      },
    });

    return this.buildAuthResponse(user);
  }

  async resetPassword(dto: ResetPasswordDto) {
    const rawTarget = dto.target.trim();
    const normalizedTarget = rawTarget.includes('@') ? rawTarget.toLowerCase() : rawTarget;

    // Validate & consume OTP before leaking user existence
    await this.consumeValidOtp(normalizedTarget, 'RESET_PASSWORD', dto.otpCode, true);

    const user = await this.prisma.user.findFirst({
      where: { OR: [{ phone: normalizedTarget }, { email: normalizedTarget }] },
    });

    if (!user) {
      throw new BadRequestException('รหัส OTP ไม่ถูกต้องหรือหมดอายุแล้ว');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'RESET_PASSWORD',
        entityType: 'USER',
        entityId: user.id,
      },
    });

    return { message: 'ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่' };
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('ไม่พบข้อมูลผู้ใช้');
    }
    return this.sanitizeUser(user);
  }

  private buildAuthResponse(user: {
    id: string;
    citizenId: string;
    username: string;
    prefix: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    organization: string;
    agencyType: string;
    role: string;
    authMethod: string;
    phoneVerified: boolean;
    pdpaAcceptedAt: Date;
    createdAt: Date;
  }) {
    const payload = { sub: user.id, username: user.username, role: user.role };
    return {
      accessToken: this.jwtService.sign(payload),
      user: this.sanitizeUser(user),
    };
  }

  private sanitizeUser(user: {
    id: string;
    citizenId: string;
    username: string;
    prefix: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    organization: string;
    agencyType: string;
    role: string;
    authMethod: string;
    phoneVerified: boolean;
    pdpaAcceptedAt: Date;
    createdAt: Date;
  }) {
    return {
      id: user.id,
      citizenId: user.citizenId,
      username: user.username,
      prefix: user.prefix,
      firstName: user.firstName,
      lastName: user.lastName,
      fullName: `${user.prefix}${user.firstName} ${user.lastName}`,
      email: user.email,
      phone: user.phone,
      organization: user.organization,
      agencyType: user.agencyType,
      role: user.role,
      authMethod: user.authMethod,
      phoneVerified: user.phoneVerified,
      pdpaAcceptedAt: user.pdpaAcceptedAt,
      createdAt: user.createdAt,
    };
  }
}
