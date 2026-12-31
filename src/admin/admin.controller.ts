import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { diskStorage } from 'multer';
import { AdminService } from './admin.service';
import {
  CreateAnnouncementDto,
  CreateCourseDto,
  CreateKnowledgeArticleDto,
  CreateLessonDto,
  CreateQuestionDto,
  ReviewRadioEquipmentDto,
  ToggleQuestionSetDto,
  UpdateAnnouncementDto,
  UpdateCertificateStatusDto,
  UpdateCourseDto,
  UpdateCourseQuestionSetDto,
  UpdateKnowledgeArticleDto,
  UpdateLessonDto,
  UpdateUserAccessDto,
} from './dto/admin.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';

const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/ogg']);
const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.webm', '.ogg']);
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

function safeUnlinkFile(filePath?: string): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Non-fatal
  }
}

function readHeaderBytes(filePath: string, length = 16): Buffer {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, 0);
    return buf;
  } finally {
    fs.closeSync(fd);
  }
}

function hasValidImageMagicBytes(filePath: string): boolean {
  const buf = readHeaderBytes(filePath, 16);
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isWebp =
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return isJpeg || isPng || isWebp;
}

function hasValidVideoMagicBytes(filePath: string): boolean {
  const buf = readHeaderBytes(filePath, 16);
  const isMp4 = buf.subarray(4, 8).toString('ascii') === 'ftyp';
  const isWebm = buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  const isOgg = buf.subarray(0, 4).toString('ascii') === 'OggS';
  return isMp4 || isWebm || isOgg;
}

const imageMulterOptions = {
  storage: diskStorage({
    destination: (_req: unknown, _file: unknown, cb: (error: Error | null, dest: string) => void) => {
      const dest = path.join(process.cwd(), 'uploads', 'images');
      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    },
    filename: (_req: unknown, file: Express.Multer.File, cb: (error: Error | null, name: string) => void) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_IMAGE_EXTS.has(ext) ? ext : '.jpg';
      const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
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
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype) || !ALLOWED_IMAGE_EXTS.has(ext)) {
      return cb(
        new BadRequestException('รองรับเฉพาะไฟล์รูปภาพ .jpg, .jpeg, .png หรือ .webp เท่านั้น'),
        false,
      );
    }
    cb(null, true);
  },
};

@ApiTags('Admin')
@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN', 'OFFICER')
@ApiBearerAuth()
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('overview')
  @ApiOperation({ summary: 'ดูสถิติ KPI และ Audit Log สำหรับเจ้าหน้าที่/ผู้ดูแลระบบ' })
  getOverview() {
    return this.adminService.getDashboardOverview();
  }

  @Get('certificates')
  @ApiOperation({ summary: 'จัดการและค้นหาใบรับรองทั้งหมดในระบบ (รองรับ Pagination ระดับ DB)' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  listCertificates(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listCertificates(
      status,
      search,
      page ? Number(page) : 1,
      limit ? Number(limit) : 10,
    );
  }

  @Get('certificates/export')
  @ApiOperation({ summary: 'ส่งออกทะเบียนใบรับรองเป็นไฟล์ CSV (UTF-8 BOM รองรับภาษาไทยใน Excel)' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  async exportCertificatesCsv(
    @Res() res: Response,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    const csv = await this.adminService.exportCertificatesCsv(status, search);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="mrtc-certificates-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    res.send(csv);
  }

  @Patch('certificates/:id/status')
  @ApiOperation({ summary: 'อัปเดตสถานะใบรับรอง (อนุมัติ/คืนสิทธิ์ หรือเพิกถอน)' })
  updateCertificateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateCertificateStatusDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.updateCertificateStatus(id, dto, user.userId);
  }

  @Post('announcements')
  @ApiOperation({ summary: 'เพิ่มข่าวสาร/ประกาศใหม่' })
  createAnnouncement(@Body() dto: CreateAnnouncementDto, @CurrentUser() user: AuthUser) {
    return this.adminService.createAnnouncement(dto, user.userId);
  }

  @Patch('announcements/:id')
  @ApiOperation({ summary: 'แก้ไขข่าวสาร/ประกาศ หรือปักหมุด' })
  updateAnnouncement(
    @Param('id') id: string,
    @Body() dto: UpdateAnnouncementDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.updateAnnouncement(id, dto, user.userId);
  }

  @Delete('announcements/:id')
  @ApiOperation({ summary: 'ลบข่าวสาร/ประกาศ' })
  deleteAnnouncement(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.adminService.deleteAnnouncement(id, user.userId);
  }

  @Get('questions')
  @ApiOperation({ summary: 'ดูคลังข้อสอบทั้งหมด (รองรับ Pagination ระดับ DB)' })
  @ApiQuery({ name: 'courseId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  listQuestions(
    @Query('courseId') courseId?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listQuestions(
      courseId,
      search,
      page ? Number(page) : 1,
      limit ? Number(limit) : 10,
    );
  }

  @Post('questions')
  @ApiOperation({ summary: 'เพิ่มข้อสอบใหม่เข้าสู่คลังข้อสอบ' })
  createQuestion(@Body() dto: CreateQuestionDto, @CurrentUser() user: AuthUser) {
    return this.adminService.createQuestion(dto, user.userId);
  }

  @Delete('questions/:id')
  @ApiOperation({ summary: 'ลบข้อสอบ' })
  deleteQuestion(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.adminService.deleteQuestion(id, user.userId);
  }

  @Get('question-sets')
  @ApiOperation({ summary: 'ดูรายการชุดข้อสอบ (จัดกลุ่มตามหลักสูตรและชื่อชุด เช่น ชุดที่ 1 มี 10 ข้อ)' })
  @ApiQuery({ name: 'courseId', required: false })
  @ApiQuery({ name: 'search', required: false })
  listQuestionSets(@Query('courseId') courseId?: string, @Query('search') search?: string) {
    return this.adminService.listQuestionSets(courseId, search);
  }

  @Get('question-sets/:courseId/items')
  @ApiOperation({ summary: 'ดูรายการข้อสอบทั้งหมดภายในชุดข้อสอบที่ระบุ' })
  @ApiQuery({ name: 'setName', required: true })
  getQuestionSetItems(
    @Param('courseId') courseId: string,
    @Query('setName') setName: string,
  ) {
    return this.adminService.getQuestionSetItems(courseId, setName || 'ชุดที่ 1');
  }

  @Patch('question-sets/:courseId/toggle')
  @ApiOperation({ summary: 'เปิด/ปิดใช้งานชุดข้อสอบทั้งชุด' })
  toggleQuestionSet(
    @Param('courseId') courseId: string,
    @Body() dto: ToggleQuestionSetDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.toggleQuestionSet(courseId, dto, user.userId);
  }

  @Delete('question-sets/:courseId')
  @ApiOperation({ summary: 'ลบชุดข้อสอบทั้งชุด' })
  @ApiQuery({ name: 'setName', required: true })
  deleteQuestionSet(
    @Param('courseId') courseId: string,
    @Query('setName') setName: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.deleteQuestionSet(courseId, setName || '', user.userId);
  }

  @Get('courses')
  @ApiOperation({ summary: 'ดูหลักสูตรและบทเรียนวิดีโอทั้งหมดสำหรับเจ้าหน้าที่' })
  listCoursesWithLessons() {
    return this.adminService.listCoursesWithLessons();
  }

  @Post('courses')
  @ApiOperation({ summary: 'สร้างหลักสูตรอบรมใหม่' })
  createCourse(@Body() dto: CreateCourseDto, @CurrentUser() user: AuthUser) {
    return this.adminService.createCourse(dto, user.userId);
  }

  @Patch('courses/:courseId')
  @ApiOperation({ summary: 'แก้ไขข้อมูลหลักสูตรอบรม' })
  updateCourse(
    @Param('courseId') courseId: string,
    @Body() dto: UpdateCourseDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.updateCourse(courseId, dto, user.userId);
  }

  @Delete('courses/:courseId')
  @ApiOperation({ summary: 'ลบหลักสูตรอบรม' })
  deleteCourse(@Param('courseId') courseId: string, @CurrentUser() user: AuthUser) {
    return this.adminService.deleteCourse(courseId, user.userId);
  }

  @Get('courses/:courseId/questions')
  @ApiOperation({ summary: 'ดูชุดข้อสอบของหลักสูตรนี้และข้อสอบจากหลักสูตรอื่นสำหรับเลือกใช้งาน' })
  getCourseQuestionSet(@Param('courseId') courseId: string) {
    return this.adminService.getCourseQuestionSet(courseId);
  }

  @Patch('courses/:courseId/question-set')
  @ApiOperation({ summary: 'เลือกชุดข้อสอบที่เปิดใช้ในหลักสูตร ดึงข้อสอบจากหลักสูตรอื่น และตั้งค่าการสอบ' })
  updateCourseQuestionSet(
    @Param('courseId') courseId: string,
    @Body() dto: UpdateCourseQuestionSetDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.updateCourseQuestionSet(courseId, dto, user.userId);
  }

  @Post('courses/:courseId/lessons')
  @ApiOperation({ summary: 'เพิ่มบทเรียนวิดีโอใหม่ในหลักสูตร' })
  createLesson(
    @Param('courseId') courseId: string,
    @Body() dto: CreateLessonDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.createLesson(courseId, dto, user.userId);
  }

  @Patch('lessons/:lessonId')
  @ApiOperation({ summary: 'แก้ไขข้อมูลบทเรียน ลิงก์วิดีโอ และความยาววิดีโอ' })
  updateLesson(
    @Param('lessonId') lessonId: string,
    @Body() dto: UpdateLessonDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.updateLesson(lessonId, dto, user.userId);
  }

  @Post('lessons/:lessonId/upload-video')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'อัปโหลดไฟล์วิดีโอ .mp4 / .webm / .ogg เข้าสู่บทเรียน (สูงสุด 500MB)' })
  @UseInterceptors(
    FileInterceptor('video', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const dest = path.join(process.cwd(), 'uploads', 'videos');
          fs.mkdirSync(dest, { recursive: true });
          cb(null, dest);
        },
        filename: (_req, file, cb) => {
          const ext = path.extname(file.originalname).toLowerCase();
          const safeExt = ALLOWED_VIDEO_EXTS.has(ext) ? ext : '.mp4';
          const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
          cb(null, unique);
        },
      }),
      limits: { fileSize: 500 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (!ALLOWED_VIDEO_MIMES.has(file.mimetype) || !ALLOWED_VIDEO_EXTS.has(ext)) {
          return cb(
            new BadRequestException('รองรับเฉพาะไฟล์วิดีโอ .mp4, .webm หรือ .ogg เท่านั้น'),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  async uploadLessonVideo(
    @Param('lessonId') lessonId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('videoDurationSec') videoDurationSec: string | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) {
      throw new BadRequestException('กรุณาแนบไฟล์วิดีโอ (.mp4, .webm, .ogg)');
    }
    try {
      if (!hasValidVideoMagicBytes(file.path)) {
        throw new BadRequestException('เนื้อหาไฟล์ไม่ตรงกับรูปแบบวิดีโอ .mp4, .webm หรือ .ogg ที่ถูกต้อง');
      }
      const parsedDuration = videoDurationSec ? Number(videoDurationSec) : undefined;
      const publicUrl = `/uploads/videos/${file.filename}`;
      return await this.adminService.attachUploadedVideo(
        lessonId,
        publicUrl,
        Number.isFinite(parsedDuration) ? parsedDuration : undefined,
        user.userId,
      );
    } catch (err) {
      safeUnlinkFile(file.path);
      throw err;
    }
  }

  @Post('courses/:courseId/upload-thumbnail')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'อัปโหลดรูปปกหลักสูตร (.jpg / .png / .webp สูงสุด 5MB)' })
  @UseInterceptors(FileInterceptor('image', imageMulterOptions))
  async uploadCourseThumbnail(
    @Param('courseId') courseId: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) {
      throw new BadRequestException('กรุณาแนบไฟล์รูปภาพ (.jpg, .png, .webp)');
    }
    try {
      if (!hasValidImageMagicBytes(file.path)) {
        throw new BadRequestException('เนื้อหาไฟล์ไม่ตรงกับรูปแบบรูปภาพ .jpg, .png หรือ .webp ที่ถูกต้อง');
      }
      const publicUrl = `/uploads/images/${file.filename}`;
      return await this.adminService.attachCourseThumbnail(courseId, publicUrl, user.userId);
    } catch (err) {
      safeUnlinkFile(file.path);
      throw err;
    }
  }

  @Post('lessons/:lessonId/upload-thumbnail')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'อัปโหลดรูปประกอบบทเรียน (.jpg / .png / .webp สูงสุด 5MB)' })
  @UseInterceptors(FileInterceptor('image', imageMulterOptions))
  async uploadLessonThumbnail(
    @Param('lessonId') lessonId: string,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file) {
      throw new BadRequestException('กรุณาแนบไฟล์รูปภาพ (.jpg, .png, .webp)');
    }
    try {
      if (!hasValidImageMagicBytes(file.path)) {
        throw new BadRequestException('เนื้อหาไฟล์ไม่ตรงกับรูปแบบรูปภาพ .jpg, .png หรือ .webp ที่ถูกต้อง');
      }
      const publicUrl = `/uploads/images/${file.filename}`;
      return await this.adminService.attachLessonThumbnail(lessonId, publicUrl, user.userId);
    } catch (err) {
      safeUnlinkFile(file.path);
      throw err;
    }
  }

  @Delete('lessons/:lessonId')
  @ApiOperation({ summary: 'ลบบทเรียนออกจากหลักสูตร' })
  deleteLesson(@Param('lessonId') lessonId: string, @CurrentUser() user: AuthUser) {
    return this.adminService.deleteLesson(lessonId, user.userId);
  }

  @Get('users')
  @ApiOperation({ summary: 'ดูรายชื่อผู้ใช้งานและบทบาททั้งหมด (Pagination ระดับ DB + PDPA Masking)' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'role', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  listUsers(
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listUsers(
      search,
      role,
      page ? Number(page) : 1,
      limit ? Number(limit) : 15,
    );
  }

  @Patch('users/:id')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'เปลี่ยนบทบาทหรือระงับบัญชีผู้ใช้งาน (เฉพาะ ADMIN + เพิกถอน Token ทันที)' })
  updateUserAccess(
    @Param('id') id: string,
    @Body() dto: UpdateUserAccessDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.updateUserAccess(id, dto, user.userId);
  }

  @Get('radios')
  @ApiOperation({ summary: 'ดูรายการคำขอลงทะเบียนเครื่องวิทยุสื่อสาร (กสทช.) สำหรับเจ้าหน้าที่' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  listRadioEquipments(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listRadioEquipments(
      status,
      search,
      page ? Number(page) : 1,
      limit ? Number(limit) : 15,
    );
  }

  @Patch('radios/:id/review')
  @ApiOperation({ summary: 'พิจารณาอนุมัติหรือไม่อนุมัติคำขอลงทะเบียนเครื่องวิทยุสื่อสาร (กสทช.)' })
  reviewRadioEquipment(
    @Param('id') id: string,
    @Body() dto: ReviewRadioEquipmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.reviewRadioEquipment(id, dto, user.userId);
  }

  @Get('knowledge')
  @ApiOperation({ summary: 'ดูบทความคลังความรู้ทั้งหมดสำหรับเจ้าหน้าที่' })
  listKnowledgeArticles() {
    return this.adminService.listKnowledgeArticles();
  }

  @Post('knowledge')
  @ApiOperation({ summary: 'เพิ่มบทความคลังความรู้ / คู่มือ / กฎหมาย กสทช.' })
  createKnowledgeArticle(
    @Body() dto: CreateKnowledgeArticleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.createKnowledgeArticle(dto, user.userId);
  }

  @Patch('knowledge/:id')
  @ApiOperation({ summary: 'แก้ไขบทความคลังความรู้ / คู่มือ / กฎหมาย กสทช.' })
  updateKnowledgeArticle(
    @Param('id') id: string,
    @Body() dto: UpdateKnowledgeArticleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.updateKnowledgeArticle(id, dto, user.userId);
  }

  @Delete('knowledge/:id')
  @ApiOperation({ summary: 'ลบบทความคลังความรู้' })
  deleteKnowledgeArticle(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.adminService.deleteKnowledgeArticle(id, user.userId);
  }
}
