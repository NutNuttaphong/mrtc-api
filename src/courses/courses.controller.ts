import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { CoursesService } from './courses.service';
import { UpdateLessonProgressDto } from './dto/lesson-progress.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { AUTH_COOKIE_NAME, extractCookie } from '../common/utils/cookie.util';

@ApiTags('Courses')
@Controller('courses')
export class CoursesController {
  constructor(
    private readonly coursesService: CoursesService,
    private readonly jwtService: JwtService,
  ) {}

  private extractOptionalUserId(req: Request): string | undefined {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7)
      : extractCookie(req.headers.cookie, AUTH_COOKIE_NAME);
    if (!token) return undefined;
    try {
      const payload = this.jwtService.verify<{ sub: string }>(token);
      return payload.sub;
    } catch {
      return undefined;
    }
  }

  @Get()
  @ApiOperation({ summary: 'ดูรายการหลักสูตรอบรมวิทยุสื่อสารสังเคราะห์ความถี่' })
  listCourses(@Req() req: Request) {
    return this.coursesService.listCourses(this.extractOptionalUserId(req));
  }

  @Get(':courseId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'เข้าห้องเรียน ดูรายละเอียดหลักสูตร บทเรียนวิดีโอ และความคืบหน้า (ต้องเข้าสู่ระบบ)' })
  getCourseDetail(@Param('courseId') courseId: string, @CurrentUser() user: AuthUser) {
    return this.coursesService.getCourseDetail(courseId, user.userId);
  }

  @Post(':courseId/lessons/:lessonId/progress')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'บันทึกเวลารับชมวิดีโอของบทเรียน (ปลดล็อกจบบทเรียนอัตโนมัติเมื่อชมครบ)' })
  updateLessonProgress(
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
    @Body() dto: UpdateLessonProgressDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.coursesService.updateLessonProgress(
      courseId,
      lessonId,
      user.userId,
      dto.watchedSeconds,
    );
  }

  @Post(':courseId/lessons/:lessonId/complete')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ยืนยันการเรียนจบบทเรียน (ตรวจสอบว่าชมวิดีโอครบเกณฑ์แล้ว)' })
  completeLesson(
    @Param('courseId') courseId: string,
    @Param('lessonId') lessonId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.coursesService.completeLesson(courseId, lessonId, user.userId);
  }
}
