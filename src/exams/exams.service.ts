import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { maskCitizenId } from '../common/utils/citizen-id.util';
import { SaveExamDraftDto, SubmitExamDto } from './dto/exam.dto';

const EXAM_SUBMIT_GRACE_SECONDS = 30;
const DEFAULT_MAX_DAILY_ATTEMPTS = 3;
const DEFAULT_COOLDOWN_MINUTES = 10;

interface StoredQuestionEntry {
  id: string;
  order?: number[];
}

function parseAttemptQuestions(rawJson: string): StoredQuestionEntry[] {
  const parsed = JSON.parse(rawJson) as unknown[];
  return parsed.map((item) => {
    if (typeof item === 'string') {
      return { id: item };
    }
    const obj = item as { id: string; order?: number[] };
    return { id: obj.id, order: Array.isArray(obj.order) ? obj.order : undefined };
  });
}

function buildShuffledOrder(length: number): number[] {
  const indices = Array.from({ length }, (_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  return indices;
}

function applyOptionOrder(options: string[], order?: number[]): string[] {
  if (!order || order.length !== options.length) return options;
  return order.map((origIdx) => options[origIdx]);
}

@Injectable()
export class ExamsService {
  constructor(private readonly prisma: PrismaService) {}

  private getMaxDailyAttempts(): number {
    const val = Number(process.env.EXAM_MAX_DAILY_ATTEMPTS);
    return Number.isFinite(val) && val > 0 ? val : DEFAULT_MAX_DAILY_ATTEMPTS;
  }

  private getCooldownMinutes(): number {
    const val = Number(process.env.EXAM_COOLDOWN_MINUTES);
    return Number.isFinite(val) && val >= 0 ? val : DEFAULT_COOLDOWN_MINUTES;
  }

  async startExam(courseId: string, userId: string) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      include: {
        lessons: { select: { id: true } },
        questions: { where: { isActive: true } },
      },
    });

    if (!course || !course.isPublished) {
      throw new NotFoundException('ไม่พบหลักสูตรที่ระบุ');
    }

    if (course.lessons.length === 0) {
      throw new BadRequestException('หลักสูตรนี้ยังไม่มีบทเรียนวิดีโอ ไม่สามารถเข้าทำแบบทดสอบได้');
    }

    const completedCount = await this.prisma.lessonProgress.count({
      where: {
        userId,
        completed: true,
        lessonId: { in: course.lessons.map((l) => l.id) },
      },
    });

    if (completedCount < course.lessons.length) {
      throw new BadRequestException(
        `กรุณาเรียนให้ครบทุกบทเรียนก่อนเข้าสอบ (${completedCount}/${course.lessons.length} บทเรียน)`,
      );
    }

    if (course.questions.length === 0) {
      throw new BadRequestException('หลักสูตรนี้ยังไม่มีคลังข้อสอบ');
    }

    // Check for an existing IN_PROGRESS attempt to resume cleanly (prevents refresh data loss)
    const activeAttempt = await this.prisma.examAttempt.findFirst({
      where: { userId, courseId, status: 'IN_PROGRESS' },
      orderBy: { startedAt: 'desc' },
    });

    const totalDurationSec = course.examDurationMin * 60;

    if (activeAttempt) {
      const elapsedSec = Math.floor((Date.now() - activeAttempt.startedAt.getTime()) / 1000);
      const remainingSeconds = totalDurationSec - elapsedSec;

      if (remainingSeconds > 10) {
        const entries = parseAttemptQuestions(activeAttempt.questionIdsJson);
        const qMap = new Map(course.questions.map((q) => [q.id, q]));
        const orderedQuestions = entries
          .map((entry) => {
            const q = qMap.get(entry.id);
            return q ? { q, order: entry.order } : null;
          })
          .filter((item): item is { q: (typeof course.questions)[number]; order: number[] | undefined } =>
            Boolean(item),
          );

        const savedAnswers = activeAttempt.answersJson
          ? (JSON.parse(activeAttempt.answersJson) as Record<string, number>)
          : {};

        return {
          attemptId: activeAttempt.id,
          courseId: course.id,
          courseTitle: course.title,
          passingScore: course.passingScore,
          durationMinutes: course.examDurationMin,
          remainingSeconds,
          resumed: true,
          savedAnswers,
          startedAt: activeAttempt.startedAt,
          questions: orderedQuestions.map(({ q, order }, idx) => ({
            index: idx + 1,
            id: q.id,
            questionText: q.questionText,
            options: applyOptionOrder(JSON.parse(q.optionsJson) as string[], order),
          })),
        };
      }

      // Expired unsubmitted attempt -> close it as expired before starting fresh
      await this.prisma.examAttempt.update({
        where: { id: activeAttempt.id },
        data: { status: 'EXPIRED', submittedAt: new Date() },
      });
    }

    // Enforce Exam Integrity Policy: rolling 24h max attempts & failed-attempt cooldown
    const maxDailyAttempts = this.getMaxDailyAttempts();
    const cooldownMinutes = this.getCooldownMinutes();
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentCompleted =
      (await this.prisma.examAttempt.findMany({
        where: {
          userId,
          courseId,
          status: 'COMPLETED',
          submittedAt: { gte: since24h },
        },
        orderBy: { submittedAt: 'desc' },
      })) || [];

    if (recentCompleted.length >= maxDailyAttempts) {
      throw new BadRequestException(
        `คุณทำแบบทดสอบหลักสูตรนี้ครบ ${maxDailyAttempts} ครั้งภายใน 24 ชั่วโมงแล้ว กรุณาเว้นช่วงเพื่อทบทวนบทเรียนก่อนเข้าสอบใหม่`,
      );
    }

    const latestCompleted = recentCompleted[0];
    if (
      cooldownMinutes > 0 &&
      latestCompleted &&
      !latestCompleted.passed &&
      latestCompleted.submittedAt
    ) {
      const nextAllowedMs = latestCompleted.submittedAt.getTime() + cooldownMinutes * 60_000;
      if (Date.now() < nextAllowedMs) {
        const waitMinutes = Math.max(1, Math.ceil((nextAllowedMs - Date.now()) / 60_000));
        throw new BadRequestException(
          `กรุณาทบทวนบทเรียนก่อนทำแบบทดสอบรอบถัดไป สามารถเข้าสอบได้อีกครั้งในอีก ${waitMinutes} นาที (ระยะพักระหว่างรอบ ${cooldownMinutes} นาที)`,
        );
      }
    }

    // Randomize questions cleanly using Fisher-Yates
    const shuffled = [...course.questions];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const selected = shuffled.slice(0, Math.min(course.examQuestionCount, shuffled.length));
    const storedEntries: StoredQuestionEntry[] = selected.map((q) => {
      const rawOptions = JSON.parse(q.optionsJson) as string[];
      return {
        id: q.id,
        order: buildShuffledOrder(rawOptions.length),
      };
    });

    const attempt = await this.prisma.examAttempt.create({
      data: {
        userId,
        courseId,
        questionIdsJson: JSON.stringify(storedEntries),
        totalQuestions: selected.length,
        status: 'IN_PROGRESS',
      },
    });

    return {
      attemptId: attempt.id,
      courseId: course.id,
      courseTitle: course.title,
      passingScore: course.passingScore,
      durationMinutes: course.examDurationMin,
      remainingSeconds: totalDurationSec,
      resumed: false,
      savedAnswers: {},
      startedAt: attempt.startedAt,
      attemptPolicy: {
        dailyAttemptsUsed: recentCompleted.length + 1,
        maxDailyAttempts,
        cooldownMinutes,
      },
      questions: selected.map((q, idx) => ({
        index: idx + 1,
        id: q.id,
        questionText: q.questionText,
        options: applyOptionOrder(JSON.parse(q.optionsJson) as string[], storedEntries[idx].order),
      })),
    };
  }

  async saveDraft(attemptId: string, userId: string, dto: SaveExamDraftDto) {
    const attempt = await this.prisma.examAttempt.findUnique({
      where: { id: attemptId },
      include: { course: true },
    });

    if (!attempt) {
      throw new NotFoundException('ไม่พบรอบการสอบนี้');
    }
    if (attempt.userId !== userId) {
      throw new ForbiddenException('ไม่มีสิทธิ์บันทึกข้อสอบของผู้ใช้อื่น');
    }
    if (attempt.status !== 'IN_PROGRESS') {
      throw new BadRequestException('รอบการสอบนี้สิ้นสุดลงแล้ว');
    }

    const deadlineMs =
      attempt.startedAt.getTime() + (attempt.course.examDurationMin * 60 + EXAM_SUBMIT_GRACE_SECONDS) * 1000;
    if (Date.now() > deadlineMs) {
      throw new BadRequestException('หมดเวลาทำแบบทดสอบแล้ว');
    }

    await this.prisma.examAttempt.update({
      where: { id: attempt.id },
      data: { answersJson: JSON.stringify(dto.answers) },
    });

    return { saved: true, answeredCount: Object.keys(dto.answers).length };
  }

  async submitExam(attemptId: string, userId: string, dto: SubmitExamDto) {
    const attempt = await this.prisma.examAttempt.findUnique({
      where: { id: attemptId },
      include: { course: true, user: true },
    });

    if (!attempt) {
      throw new NotFoundException('ไม่พบรอบการสอบนี้');
    }
    if (attempt.userId !== userId) {
      throw new ForbiddenException('ไม่มีสิทธิ์ส่งข้อสอบของผู้ใช้อื่น');
    }
    if (attempt.status !== 'IN_PROGRESS') {
      throw new BadRequestException('รอบการสอบนี้ถูกส่งคำตอบหรือสิ้นสุดลงแล้ว');
    }

    // Server-side exam time enforcement (+30s network grace period)
    if (attempt.startedAt && attempt.course.examDurationMin) {
      const deadlineMs =
        attempt.startedAt.getTime() +
        (attempt.course.examDurationMin * 60 + EXAM_SUBMIT_GRACE_SECONDS) * 1000;
      if (Date.now() > deadlineMs) {
        await this.prisma.examAttempt.update({
          where: { id: attempt.id },
          data: { status: 'EXPIRED', submittedAt: new Date() },
        });
        throw new BadRequestException(
          'หมดเวลาทำแบบทดสอบแล้วตามเวลาของระบบ กรุณาเริ่มทำแบบทดสอบรอบใหม่',
        );
      }
    }

    const entries = parseAttemptQuestions(attempt.questionIdsJson);
    const questionIds = entries.map((e) => e.id);
    const questions = await this.prisma.examQuestion.findMany({
      where: { id: { in: questionIds } },
    });
    const questionMap = new Map(questions.map((q) => [q.id, q]));

    let correctCount = 0;
    const review = entries.map((entry, idx) => {
      const q = questionMap.get(entry.id);
      const rawOptions = q ? (JSON.parse(q.optionsJson) as string[]) : [];
      const displayedOptions = applyOptionOrder(rawOptions, entry.order);
      const selectedDisplayedIndex = typeof dto.answers[entry.id] === 'number' ? dto.answers[entry.id] : -1;

      // Map displayed choice index back to original DB option index for exact grading
      const selectedOriginalIndex =
        selectedDisplayedIndex >= 0 && entry.order && entry.order.length === rawOptions.length
          ? entry.order[selectedDisplayedIndex]
          : selectedDisplayedIndex;

      const displayedCorrectIndex =
        q && entry.order && entry.order.length === rawOptions.length
          ? entry.order.indexOf(q.correctIndex)
          : (q?.correctIndex ?? -1);

      const isCorrect = q ? selectedOriginalIndex === q.correctIndex : false;
      if (isCorrect) correctCount++;

      return {
        index: idx + 1,
        questionId: entry.id,
        questionText: q?.questionText ?? '',
        options: displayedOptions,
        selectedIndex: selectedDisplayedIndex,
        correctIndex: displayedCorrectIndex,
        isCorrect,
        explanation: q?.explanation ?? null,
      };
    });

    const total = questionIds.length || 1;
    const scorePercent = Math.round((correctCount / total) * 100);
    const passed = scorePercent >= attempt.course.passingScore;
    const submittedAt = new Date();

    // Atomic conditional update inside transaction prevents concurrent double-submit race (BUG-007)
    const certificate = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.examAttempt.updateMany({
        where: { id: attempt.id, status: 'IN_PROGRESS' },
        data: {
          answersJson: JSON.stringify(dto.answers),
          correctCount,
          scorePercent,
          passed,
          status: 'COMPLETED',
          submittedAt,
        },
      });

      if (claimed.count === 0) {
        throw new BadRequestException('รอบการสอบนี้ถูกส่งคำตอบหรือสิ้นสุดลงแล้ว');
      }

      let issuedCert = null;
      if (passed) {
        issuedCert = await this.issueOrReuseCertificate(
          tx,
          attempt.user,
          attempt.course,
          attempt.id,
          scorePercent,
        );
      }

      await tx.auditLog.create({
        data: {
          userId,
          action: passed ? 'EXAM_PASSED' : 'EXAM_FAILED',
          entityType: 'EXAM_ATTEMPT',
          entityId: attempt.id,
          detail: `Course ${attempt.course.code} score=${scorePercent}% (${correctCount}/${total})`,
        },
      });

      return issuedCert;
    });

    const cooldownMinutes = this.getCooldownMinutes();
    const nextRetryAt =
      !passed && cooldownMinutes > 0
        ? new Date(submittedAt.getTime() + cooldownMinutes * 60_000)
        : null;

    return {
      attemptId: attempt.id,
      courseId: attempt.courseId,
      courseTitle: attempt.course.title,
      totalQuestions: total,
      correctCount,
      scorePercent,
      passingScore: attempt.course.passingScore,
      passed,
      submittedAt,
      cooldownMinutes: !passed ? cooldownMinutes : 0,
      nextRetryAt,
      certificate,
      review,
    };
  }

  async getMyAttempts(userId: string) {
    return this.prisma.examAttempt.findMany({
      where: { userId, status: 'COMPLETED' },
      orderBy: { submittedAt: 'desc' },
      include: {
        course: { select: { id: true, code: true, title: true, passingScore: true } },
      },
    });
  }

  private async issueOrReuseCertificate(
    tx: Pick<PrismaService, 'certificate' | 'auditLog'>,
    user: {
      id: string;
      prefix: string;
      firstName: string;
      lastName: string;
      citizenId: string;
      organization: string;
    },
    course: { id: string; code: string; title: string },
    examAttemptId: string,
    scorePercent: number,
  ) {
    const existing = await tx.certificate.findFirst({
      where: { userId: user.id, courseId: course.id, status: 'ACTIVE', expiresAt: { gt: new Date() } },
      orderBy: { issuedAt: 'desc' },
    });

    if (existing) {
      return existing;
    }

    const buddhistYear = new Date().getFullYear() + 543;
    const randomPart = crypto.randomInt(100000, 999999);
    const certificateNo = `MRTC-${buddhistYear}-${randomPart}`;
    const verificationHash = crypto
      .createHash('sha256')
      .update(`${certificateNo}:${user.id}:${course.id}:${Date.now()}`)
      .digest('hex')
      .slice(0, 24)
      .toUpperCase();

    const expiresAt = new Date();
    expiresAt.setFullYear(expiresAt.getFullYear() + 5);

    const cert = await tx.certificate.create({
      data: {
        certificateNo,
        verificationHash,
        userId: user.id,
        courseId: course.id,
        examAttemptId,
        holderFullName: `${user.prefix}${user.firstName} ${user.lastName}`,
        holderCitizenIdMask: maskCitizenId(user.citizenId),
        holderOrganization: user.organization,
        scorePercent,
        status: 'ACTIVE',
        expiresAt,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: user.id,
        action: 'CERTIFICATE_ISSUED',
        entityType: 'CERTIFICATE',
        entityId: cert.id,
        detail: `Issued ${cert.certificateNo} for ${course.code}`,
      },
    });

    return cert;
  }
}
