import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import {
  LoginDto,
  RegisterDto,
  RequestOtpDto,
  ResetPasswordDto,
  ThaiDLoginDto,
  VerifyOtpDto,
} from './dto/auth.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('otp/request')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'ขอรหัส OTP สำหรับสมัครสมาชิกหรือกู้คืนรหัสผ่าน (Rate Limited)' })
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
  @ApiOperation({ summary: 'เข้าสู่ระบบด้วย ThaiD Sandbox' })
  loginWithThaiD(@Body() dto: ThaiDLoginDto) {
    return this.authService.loginWithThaiD(dto);
  }

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'สมัครสมาชิกใหม่ (ตรวจ MOD 11 + PDPA + OTP ใช้ครั้งเดียว)' })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'เข้าสู่ระบบด้วย Username / Email / เลขบัตรประชาชน (Rate Limited)' })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post('reset-password')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'ตั้งรหัสผ่านใหม่ด้วย OTP (ใช้ครั้งเดียว)' })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ดูข้อมูลผู้ใช้งานปัจจุบัน' })
  getProfile(@CurrentUser() user: AuthUser) {
    return this.authService.getProfile(user.userId);
  }
}
