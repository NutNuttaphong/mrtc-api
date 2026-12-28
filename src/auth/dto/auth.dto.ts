import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  MinLength,
} from 'class-validator';

export class RequestOtpDto {
  @ApiProperty({ example: '0812345678' })
  @IsString()
  @IsNotEmpty()
  target!: string;

  @ApiProperty({ enum: ['REGISTER', 'RESET_PASSWORD'] })
  @IsIn(['REGISTER', 'RESET_PASSWORD'])
  purpose!: 'REGISTER' | 'RESET_PASSWORD';
}

export class VerifyOtpDto {
  @ApiProperty({ example: '0812345678' })
  @IsString()
  @IsNotEmpty()
  target!: string;

  @ApiProperty({ enum: ['REGISTER', 'RESET_PASSWORD'] })
  @IsIn(['REGISTER', 'RESET_PASSWORD'])
  purpose!: 'REGISTER' | 'RESET_PASSWORD';

  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6)
  code!: string;
}

export class RegisterDto {
  @ApiProperty({ example: '1100501234567' })
  @Matches(/^\d{13}$/, { message: 'เลขประจำตัวประชาชนต้องเป็นตัวเลข 13 หลัก' })
  citizenId!: string;

  @ApiProperty({ example: 'somchai_rtp' })
  @IsString()
  @MinLength(4)
  username!: string;

  @ApiProperty({ example: 'P@ssw0rd123' })
  @IsString()
  @MinLength(8, { message: 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร' })
  password!: string;

  @ApiProperty({ example: 'นาย' })
  @IsString()
  @IsNotEmpty()
  prefix!: string;

  @ApiProperty({ example: 'สมชาย' })
  @IsString()
  @IsNotEmpty()
  firstName!: string;

  @ApiProperty({ example: 'รักชาติ' })
  @IsString()
  @IsNotEmpty()
  lastName!: string;

  @ApiProperty({ example: 'somchai@example.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: '0812345678' })
  @Matches(/^0\d{8,9}$/, { message: 'เบอร์โทรศัพท์ไม่ถูกต้อง' })
  phone!: string;

  @ApiPropertyOptional({ example: 'สถานีตำรวจนครบาลปทุมวัน' })
  @IsOptional()
  @IsString()
  organization?: string;

  @ApiPropertyOptional({ enum: ['POLICE', 'GOVERNMENT', 'PRIVATE', 'VOLUNTEER'] })
  @IsOptional()
  @IsIn(['POLICE', 'GOVERNMENT', 'PRIVATE', 'VOLUNTEER'])
  agencyType?: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  pdpaAccepted!: boolean;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6)
  otpCode!: string;

  @ApiPropertyOptional({ enum: ['STANDARD', 'THAID'] })
  @IsOptional()
  @IsIn(['STANDARD', 'THAID'])
  authMethod?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  thaiDSubjectId?: string;
}

export class LoginDto {
  @ApiProperty({ example: 'trainee01', description: 'Username, Email, or 13-digit Citizen ID' })
  @IsString()
  @IsNotEmpty()
  identifier!: string;

  @ApiProperty({ example: 'Trainee@1234' })
  @IsString()
  @IsNotEmpty()
  password!: string;
}

export class ThaiDLoginDto {
  @ApiProperty({ example: 'THAID-DEMO-001' })
  @IsString()
  @IsNotEmpty()
  authCode!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ example: '0812345678' })
  @IsString()
  @IsNotEmpty()
  target!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6)
  otpCode!: string;

  @ApiProperty({ example: 'NewPass@2026' })
  @IsString()
  @MinLength(8)
  newPassword!: string;
}

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'ร.ต.อ.' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  prefix?: string;

  @ApiPropertyOptional({ example: 'สมชาย' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  firstName?: string;

  @ApiPropertyOptional({ example: 'รักชาติ' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  lastName?: string;

  @ApiPropertyOptional({ example: '0812345678' })
  @IsOptional()
  @Matches(/^0\d{8,9}$/, { message: 'เบอร์โทรศัพท์ไม่ถูกต้อง' })
  phone?: string;

  @ApiPropertyOptional({ example: 'สถานีตำรวจนครบาลปทุมวัน' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  organization?: string;

  @ApiPropertyOptional({ enum: ['POLICE', 'GOVERNMENT', 'PRIVATE', 'VOLUNTEER'] })
  @IsOptional()
  @IsIn(['POLICE', 'GOVERNMENT', 'PRIVATE', 'VOLUNTEER'])
  agencyType?: string;
}

export class ChangePasswordDto {
  @ApiProperty({ example: 'Trainee@1234' })
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;

  @ApiProperty({ example: 'NewSecure@2026' })
  @IsString()
  @MinLength(8, { message: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร' })
  newPassword!: string;
}
