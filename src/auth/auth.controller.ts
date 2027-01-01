import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { diskStorage } from 'multer';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  LoginDto,
  RegisterDto,
  RequestOtpDto,
  ResetPasswordDto,
  ThaiDLoginDto,
  UpdateProfileDto,
  VerifyOtpDto,
} from './dto/auth.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import {
  AUTH_COOKIE_NAME,
  clearAuthCookie,
  extractCookie,
  extractRequestMeta,
  setAuthCookie,
} from '../common/utils/cookie.util';

const ALLOWED_AVATAR_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_AVATAR_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

function hasValidAvatarMagicBytes(filePath: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(16);
    fs.readSync(fd, buf, 0, 16, 0);
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isWebp =
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP';
    return isJpeg || isPng || isWebp;
  } finally {
    fs.closeSync(fd);
  }
}

const avatarMulterOptions = {
  storage: diskStorage({
    destination: (_req: unknown, _file: unknown, cb: (error: Error | null, dest: string) => void) => {
      const dest = path.join(process.cwd(), 'uploads', 'avatars');
      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    },
    filename: (_req: unknown, file: Express.Multer.File, cb: (error: Error | null, name: string) => void) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_AVATAR_EXTS.has(ext) ? ext : '.jpg';
      const unique = `avatar-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
      cb(null, unique);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (
    _req: unknown,
    file: Express.Multer.File,
    cb: (error: Error | null, accept: boolean) => void,
  ) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_AVATAR_MIMES.has(file.mimetype) || !ALLOWED_AVATAR_EXTS.has(ext)) {
      return cb(
        new BadRequestException('รองรับเฉพาะไฟล์รูปภาพ .jpg, .jpeg, .png หรือ .webp เท่านั้น'),
        false,
      );
    }
    cb(null, true);
  },
};

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('otp/request')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'ขอรหัส OTP สำหรับสมัครสมาชิกหรือกู้คืนรหัสผ่าน (Rate Limited + Hashed DB)' })
  requestOtp(@Body() dto: RequestOtpDto) {
    return this.authService.requestOtp(dto);
  }

  @Post('otp/verify')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'ตรวจสอบรหัส OTP (ป้องกันการเดาซ้ำ)' })
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authService.verifyOtp(dto);
  }

  @Post('thaid/preview')
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @ApiOperation({ summary: 'ดึงข้อมูลจำลองจาก ThaiD Sandbox เพื่อช่วยกรอกใบสมัคร' })
  verifyThaiDPreview(@Body() dto: ThaiDLoginDto) {
    return this.authService.verifyThaiDPreview(dto);
  }

  @Post('thaid/login')
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  @ApiOperation({ summary: 'เข้าสู่ระบบด้วย ThaiD Sandbox (ออก HttpOnly Cookie + JWT)' })
  async loginWithThaiD(
    @Body() dto: ThaiDLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.loginWithThaiD(dto, extractRequestMeta(req));
    setAuthCookie(res, result.accessToken);
    return result;
  }

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'สมัครสมาชิกใหม่ (ตรวจ MOD 11 + PDPA + Hashed OTP + HttpOnly Cookie)' })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.register(dto, extractRequestMeta(req));
    setAuthCookie(res, result.accessToken);
    return result;
  }

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'เข้าสู่ระบบด้วย Username / Email / เลขบัตรประชาชน (Lockout + HttpOnly Cookie)' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(dto, extractRequestMeta(req));
    setAuthCookie(res, result.accessToken);
    return result;
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ออกจากระบบ เพิกถอน JWT ฝั่งเซิร์ฟเวอร์ (Token Rotation) และล้าง HttpOnly Cookie' })
  async logout(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.logout(user.userId, extractRequestMeta(req));
    clearAuthCookie(res);
    return result;
  }

  @Post('reset-password')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'ตั้งรหัสผ่านใหม่ด้วย OTP (ใช้ครั้งเดียว + เพิกถอนเซสชันเดิม)' })
  resetPassword(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return this.authService.resetPassword(dto, extractRequestMeta(req));
  }

  @Get('session')
  @ApiOperation({
    summary: 'ตรวจสอบสถานะเซสชันปัจจุบัน (คืน HTTP 200 เสมอ เพื่อไม่ให้เกิด 401 บน Console เมื่อยังไม่ล็อกอิน)',
  })
  async getSession(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const authHeader = req.headers.authorization;
    const cookieToken = extractCookie(req.headers.cookie, AUTH_COOKIE_NAME);
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookieToken;
    const session = await this.authService.getSession(token);
    if (!session.authenticated && cookieToken) {
      clearAuthCookie(res);
    }
    return session;
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ดูข้อมูลผู้ใช้งานปัจจุบัน' })
  getProfile(@CurrentUser() user: AuthUser) {
    return this.authService.getProfile(user.userId);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'แก้ไขข้อมูลโปรไฟล์ผู้ใช้งานปัจจุบัน' })
  updateProfile(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateProfileDto,
    @Req() req: Request,
  ) {
    return this.authService.updateProfile(user.userId, dto, extractRequestMeta(req));
  }

  @Post('me/avatar')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'อัปโหลดรูปโปรไฟล์ผู้ใช้งาน (.jpg / .png / .webp สูงสุด 5MB)' })
  @UseInterceptors(FileInterceptor('avatar', avatarMulterOptions))
  async uploadAvatar(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request,
  ) {
    if (!file) {
      throw new BadRequestException('กรุณาแนบไฟล์รูปภาพโปรไฟล์ (.jpg, .png, .webp)');
    }
    try {
      if (!hasValidAvatarMagicBytes(file.path)) {
        throw new BadRequestException('เนื้อหาไฟล์ไม่ตรงกับรูปแบบรูปภาพ .jpg, .png หรือ .webp ที่ถูกต้อง');
      }
      const publicUrl = `/uploads/avatars/${file.filename}`;
      return await this.authService.updateAvatar(user.userId, publicUrl, extractRequestMeta(req));
    } catch (err) {
      try {
        if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      } catch {
        // Non-fatal
      }
      throw err;
    }
  }

  @Patch('password')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'เปลี่ยนรหัสผ่าน (เพิกถอน Token เดิมและออก HttpOnly Cookie ใหม่)' })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.changePassword(
      user.userId,
      dto,
      extractRequestMeta(req),
    );
    setAuthCookie(res, result.accessToken);
    return result;
  }
}
