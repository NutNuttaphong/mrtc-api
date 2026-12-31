import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimStringArray = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((item) => (typeof item === 'string' ? item.trim() : item))
    : value;

const SAFE_MEDIA_URL_REGEX = /^(https?:\/\/|\/uploads\/|mrtc-lecture:\/\/).+/i;

export class UpdateCertificateStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'REVOKED'] })
  @IsIn(['ACTIVE', 'REVOKED'])
  status!: 'ACTIVE' | 'REVOKED';

  @ApiPropertyOptional({ example: 'ข้อมูลหน่วยงานไม่ตรงตามหลักฐาน' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  revokedReason?: string;
}

export class CreateAnnouncementDto {
  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกหัวข้อประกาศ' })
  title!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกสรุปประกาศ' })
  summary!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกเนื้อหาประกาศ' })
  content!: string;

  @ApiProperty({ enum: ['NEWS', 'SCHEDULE', 'REGULATION', 'SYSTEM'] })
  @IsIn(['NEWS', 'SCHEDULE', 'REGULATION', 'SYSTEM'])
  category!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isPinned?: boolean;
}

export class UpdateAnnouncementDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  summary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  content?: string;

  @ApiPropertyOptional({ enum: ['NEWS', 'SCHEDULE', 'REGULATION', 'SYSTEM'] })
  @IsOptional()
  @IsIn(['NEWS', 'SCHEDULE', 'REGULATION', 'SYSTEM'])
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPinned?: boolean;
}

export class CreateQuestionDto {
  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  courseId!: string;

  @ApiPropertyOptional({ example: 'ชุดที่ 1', default: 'ชุดที่ 1' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  examSetName?: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกคำถาม' })
  questionText!: string;

  @ApiProperty({ type: [String], minItems: 4, maxItems: 4 })
  @Transform(trimStringArray)
  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @IsString({ each: true })
  @IsNotEmpty({ each: true, message: 'ตัวเลือกคำตอบทุกข้อต้องไม่เป็นค่าว่าง' })
  options!: string[];

  @ApiProperty({ minimum: 0, maximum: 3 })
  @IsInt()
  @Min(0)
  @Max(3)
  correctIndex!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  explanation?: string;
}

export class CreateLessonDto {
  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกชื่อบทเรียน' })
  title!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกคำอธิบายบทเรียน' })
  summary!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกเนื้อหาบทเรียน' })
  content!: string;

  @ApiPropertyOptional({ example: '/uploads/images/lesson-thumb.jpg' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @Matches(SAFE_MEDIA_URL_REGEX, {
    message: 'ลิงก์รูปภาพต้องขึ้นต้นด้วย https://, http:// หรือ /uploads/',
  })
  thumbnailUrl?: string;

  @ApiPropertyOptional({ example: 'mrtc-lecture://custom-ch5' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @Matches(SAFE_MEDIA_URL_REGEX, {
    message: 'ลิงก์วิดีโอต้องขึ้นต้นด้วย https://, http://, /uploads/ หรือ mrtc-lecture://',
  })
  videoUrl?: string;

  @ApiPropertyOptional({ example: 15, default: 15 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(7200)
  videoDurationSec?: number;

  @ApiPropertyOptional({ example: 20, default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(300)
  durationMinutes?: number;
}

export class UpdateLessonDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  summary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  content?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @Matches(SAFE_MEDIA_URL_REGEX, {
    message: 'ลิงก์รูปภาพต้องขึ้นต้นด้วย https://, http:// หรือ /uploads/',
  })
  thumbnailUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @Matches(SAFE_MEDIA_URL_REGEX, {
    message: 'ลิงก์วิดีโอต้องขึ้นต้นด้วย https://, http://, /uploads/ หรือ mrtc-lecture://',
  })
  videoUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(7200)
  videoDurationSec?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(300)
  durationMinutes?: number;
}

export class CreateCourseDto {
  @ApiProperty({ example: 'MRTC-SYN-03' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกรหัสหลักสูตร' })
  code!: string;

  @ApiProperty({ example: 'หลักสูตรการสื่อสารวิทยุสำหรับอาสาสมัครแจ้งเหตุ' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกชื่อหลักสูตร' })
  title!: string;

  @ApiProperty({ example: 'แนวทางประสานเหตุและใช้วิทยุสื่อสารอย่างถูกต้องตามกฎหมาย กสทช.' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกคำโปรยหลักสูตร' })
  subtitle!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกรายละเอียดหลักสูตร' })
  description!: string;

  @ApiPropertyOptional({ default: 'SYNTHESIZER_TYPE_2' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  category?: string;

  @ApiPropertyOptional({ default: 60 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1200)
  durationMinutes?: number;

  @ApiPropertyOptional({ default: 80 })
  @IsOptional()
  @IsInt()
  @Min(50)
  @Max(100)
  passingScore?: number;

  @ApiPropertyOptional({ default: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  examQuestionCount?: number;

  @ApiPropertyOptional({ default: 30 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(180)
  examDurationMin?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;
}

export class UpdateCourseDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  subtitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1200)
  durationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(50)
  @Max(100)
  passingScore?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  examQuestionCount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(180)
  examDurationMin?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;
}

export class UpdateUserAccessDto {
  @ApiPropertyOptional({ enum: ['TRAINEE', 'OFFICER', 'ADMIN'] })
  @IsOptional()
  @IsIn(['TRAINEE', 'OFFICER', 'ADMIN'])
  role?: 'TRAINEE' | 'OFFICER' | 'ADMIN';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isSuspended?: boolean;
}

export class ReviewRadioEquipmentDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ example: 'ตรวจสอบหมายเลข กสทช. ถูกต้อง อนุญาตเข้าร่วมข่าย' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  officerRemark?: string;
}

export class CreateKnowledgeArticleDto {
  @ApiProperty({ example: 'คู่มือการตั้งค่าช่องสัญญาณ Synthesizer ประเภท 2' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกหัวข้อบทความความรู้' })
  title!: string;

  @ApiProperty({ example: 'ขั้นตอนการตรวจสอบความถี่และข้อปฏิบัติตามระเบียบกองตำรวจสื่อสาร' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกคำอธิบายย่อ' })
  summary!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณากรอกเนื้อหาบทความ' })
  content!: string;

  @ApiProperty({ enum: ['MANUAL', 'LAW', 'TECHNICAL', 'FAQ'] })
  @IsIn(['MANUAL', 'LAW', 'TECHNICAL', 'FAQ'])
  category!: string;
}

export class UpdateKnowledgeArticleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  summary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  content?: string;

  @ApiPropertyOptional({ enum: ['MANUAL', 'LAW', 'TECHNICAL', 'FAQ'] })
  @IsOptional()
  @IsIn(['MANUAL', 'LAW', 'TECHNICAL', 'FAQ'])
  category?: string;
}

export class UpdateCourseQuestionSetDto {
  @ApiProperty({
    type: [String],
    description: 'รายการ ID ข้อสอบในหลักสูตรนี้ที่เปิดใช้งานเป็นชุดข้อสอบจริง',
  })
  @IsArray()
  @IsString({ each: true })
  activeQuestionIds!: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'รายการ ID ข้อสอบจากหลักสูตรอื่นที่ต้องการคัดลอกมาร่วมในชุดข้อสอบนี้',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  importQuestionIds?: string[];

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  examQuestionCount?: number;

  @ApiPropertyOptional({ example: 80 })
  @IsOptional()
  @IsInt()
  @Min(50)
  @Max(100)
  passingScore?: number;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(180)
  examDurationMin?: number;
}

export class ToggleQuestionSetDto {
  @ApiProperty({ example: 'ชุดที่ 1' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  examSetName!: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  isActive!: boolean;
}
