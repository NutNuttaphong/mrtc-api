import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ExamsService } from './exams.service';
import { SaveExamDraftDto, SubmitExamDto } from './dto/exam.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Exams')
@Controller('exams')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ExamsController {
  constructor(private readonly examsService: ExamsService) {}

  @Post('courses/:courseId/start')
  @ApiOperation({ summary: 'เริ่มทำแบบทดสอบออนไลน์ หรือกู้คืนรอบสอบเดิมที่ยังไม่หมดเวลา' })
  startExam(@Param('courseId') courseId: string, @CurrentUser() user: AuthUser) {
    return this.examsService.startExam(courseId, user.userId);
  }

  @Patch('attempts/:attemptId/draft')
  @ApiOperation({ summary: 'บันทึกคำตอบชั่วคราวอัตโนมัติ (Auto-Save กันคำตอบหายเมื่อรีเฟรช)' })
  saveDraft(
    @Param('attemptId') attemptId: string,
    @Body() dto: SaveExamDraftDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.examsService.saveDraft(attemptId, user.userId, dto);
  }

  @Post('attempts/:attemptId/submit')
  @ApiOperation({ summary: 'ส่งคำตอบแบบทดสอบ (ตรวจเวลาและคะแนนฝั่งเซิร์ฟเวอร์ + ออกใบรับรองอัตโนมัติ)' })
  submitExam(
    @Param('attemptId') attemptId: string,
    @Body() dto: SubmitExamDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.examsService.submitExam(attemptId, user.userId, dto);
  }

  @Get('my-attempts')
  @ApiOperation({ summary: 'ดูประวัติการสอบของผู้ใช้งานปัจจุบัน' })
  getMyAttempts(@CurrentUser() user: AuthUser) {
    return this.examsService.getMyAttempts(user.userId);
  }
}
