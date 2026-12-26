import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { CoursesService } from './courses.service';
import { UpdateLessonProgressDto } from './dto/lesson-progress.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Courses')
@Controller('courses')
export class CoursesController {
  constructor(
    private readonly coursesService: CoursesService,
    private readonly jwtService: JwtService,
  ) {}

  private extractOptionalUserId(req: Request): string | undefined {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) return undefined;
    try {
      const payload = this.jwtService.verify<{ sub: string }>(authHeader.slice(7));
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
  @ApiOperation({ summary: 'ดูรายละเอียดหลักสูตร บทเรียนวิดีโอ และความคืบหน้า' })
  getCourseDetail(@Param('courseId') courseId: string, @Req() req: Request) {
    return this.coursesService.getCourseDetail(courseId, this.extractOptionalUserId(req));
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
