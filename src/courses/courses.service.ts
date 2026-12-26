import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class CoursesService {
  constructor(private readonly prisma: PrismaService) {}

  async listCourses(userId?: string) {
    const courses = await this.prisma.course.findMany({
      where: { isPublished: true },
      orderBy: { sortOrder: 'asc' },
      include: {
        lessons: {
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            title: true,
            durationMinutes: true,
            videoDurationSec: true,
            sortOrder: true,
          },
        },
        _count: {
          select: { questions: { where: { isActive: true } } },
        },
      },
    });

    if (!userId) {
      return courses.map((course) => ({
        ...course,
        lessonCount: course.lessons.length,
        questionPoolCount: course._count.questions,
        progress: null,
      }));
    }

    const [progressRows, certificates] = await Promise.all([
      this.prisma.lessonProgress.findMany({
        where: { userId, completed: true },
        select: { lessonId: true },
      }),
      this.prisma.certificate.findMany({
        where: { userId, status: 'ACTIVE' },
        select: { courseId: true, certificateNo: true, id: true },
      }),
    ]);

    const completedSet = new Set(progressRows.map((p) => p.lessonId));
    const certByCourse = new Map(certificates.map((c) => [c.courseId, c]));

    return courses.map((course) => {
      const completedLessons = course.lessons.filter((l) => completedSet.has(l.id)).length;
      const totalLessons = course.lessons.length;
      const percent = totalLessons === 0 ? 100 : Math.round((completedLessons / totalLessons) * 100);
      const cert = certByCourse.get(course.id) ?? null;

      return {
        ...course,
        lessonCount: totalLessons,
        questionPoolCount: course._count.questions,
        progress: {
          completedLessons,
          totalLessons,
          percent,
          eligibleForExam: totalLessons > 0 && completedLessons >= totalLessons,
          certificate: cert,
        },
      };
    });
  }

  async getCourseDetail(courseId: string, userId?: string) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      include: {
        lessons: { orderBy: { sortOrder: 'asc' } },
        _count: { select: { questions: { where: { isActive: true } } } },
      },
    });

    if (!course || !course.isPublished) {
      throw new NotFoundException('ไม่พบหลักสูตรที่ระบุ');
    }

    let progressByLesson = new Map<string, { completed: boolean; watchedSeconds: number }>();
    let latestAttempts: Array<{
      id: string;
      scorePercent: number;
      passed: boolean;
      submittedAt: Date | null;
    }> = [];
    let certificate: { id: string; certificateNo: string; issuedAt: Date } | null = null;

    if (userId) {
      const [progressRows, attempts, cert] = await Promise.all([
        this.prisma.lessonProgress.findMany({
          where: { userId, lesson: { courseId } },
          select: { lessonId: true, completed: true, watchedSeconds: true },
        }),
        this.prisma.examAttempt.findMany({
          where: { userId, courseId, status: 'COMPLETED' },
          orderBy: { submittedAt: 'desc' },
          take: 5,
          select: { id: true, scorePercent: true, passed: true, submittedAt: true },
        }),
        this.prisma.certificate.findFirst({
          where: { userId, courseId, status: 'ACTIVE' },
          orderBy: { issuedAt: 'desc' },
          select: { id: true, certificateNo: true, issuedAt: true },
        }),
      ]);

      progressByLesson = new Map(
        progressRows.map((p) => [
          p.lessonId,
          { completed: p.completed, watchedSeconds: p.watchedSeconds },
        ]),
      );
      latestAttempts = attempts;
      certificate = cert;
    }

    const lessons = course.lessons.map((lesson) => {
      const prog = progressByLesson.get(lesson.id);
      return {
        ...lesson,
        watchedSeconds: prog?.watchedSeconds ?? 0,
        completed: prog?.completed ?? false,
      };
    });

    const completedLessons = lessons.filter((l) => l.completed).length;
    const totalLessons = lessons.length;

    return {
      ...course,
      lessons,
      questionPoolCount: course._count.questions,
      progress: {
        completedLessons,
        totalLessons,
        percent: totalLessons === 0 ? 100 : Math.round((completedLessons / totalLessons) * 100),
        eligibleForExam: totalLessons > 0 && completedLessons >= totalLessons,
      },
      latestAttempts,
      certificate,
    };
  }

  async updateLessonProgress(
    courseId: string,
    lessonId: string,
    userId: string,
    watchedSeconds: number,
  ) {
    const lesson = await this.prisma.lesson.findFirst({
      where: { id: lessonId, courseId, course: { isPublished: true } },
    });
    if (!lesson) {
      throw new NotFoundException('ไม่พบบทเรียนในหลักสูตรนี้');
    }

    const existing = await this.prisma.lessonProgress.findUnique({
      where: { userId_lessonId: { userId, lessonId } },
    });

    const now = new Date();
    const duration = Math.max(1, lesson.videoDurationSec || 15);
    const prevWatched = existing?.watchedSeconds ?? 0;

    // Already completed -> return immediately without mutating timestamps
    if (existing?.completed) {
      return this.getCourseDetail(courseId, userId);
    }

    // Strict Server-Side Anti-Cheat (BUG-002 fix):
    // - First heartbeat allows at most 3s (matches 2s client interval + 1s buffer).
    // - Subsequent heartbeats require >= 1000ms real wall-clock elapsed time and only grant whole elapsed seconds.
    // - Advances lastHeartbeatAt by wholeSeconds*1000 so rapid bursts (<1s) gain 0s and never bypass real playback time.
    let boundedWatched = prevWatched;
    let nextHeartbeatAt = existing?.lastHeartbeatAt ?? now;

    if (!existing || !existing.lastHeartbeatAt) {
      boundedWatched = Math.min(duration, Math.max(0, Math.min(watchedSeconds, 3)));
      nextHeartbeatAt = now;
    } else {
      const elapsedMs = now.getTime() - existing.lastHeartbeatAt.getTime();
      if (elapsedMs < 1000) {
        return this.getCourseDetail(courseId, userId);
      }
      const wholeElapsedSec = Math.floor(elapsedMs / 1000);
      const maxAllowedByClock = prevWatched + wholeElapsedSec;
      boundedWatched = Math.min(
        duration,
        Math.max(prevWatched, Math.min(watchedSeconds, maxAllowedByClock)),
      );
      const actualGain = boundedWatched - prevWatched;
      nextHeartbeatAt =
        actualGain >= wholeElapsedSec
          ? new Date(existing.lastHeartbeatAt.getTime() + wholeElapsedSec * 1000)
          : now;
    }

    const requiredThreshold = Math.floor(duration * 0.95);
    const isNowCompleted = boundedWatched >= requiredThreshold;

    await this.prisma.lessonProgress.upsert({
      where: { userId_lessonId: { userId, lessonId } },
      update: {
        watchedSeconds: boundedWatched,
        lastHeartbeatAt: nextHeartbeatAt,
        completed: isNowCompleted,
        completedAt: isNowCompleted ? existing?.completedAt ?? now : null,
      },
      create: {
        userId,
        lessonId,
        watchedSeconds: boundedWatched,
        lastHeartbeatAt: nextHeartbeatAt,
        completed: isNowCompleted,
        completedAt: isNowCompleted ? now : null,
      },
    });

    return this.getCourseDetail(courseId, userId);
  }

  async completeLesson(courseId: string, lessonId: string, userId: string) {
    const lesson = await this.prisma.lesson.findFirst({
      where: { id: lessonId, courseId, course: { isPublished: true } },
    });
    if (!lesson) {
      throw new NotFoundException('ไม่พบบทเรียนในหลักสูตรนี้');
    }

    const existing = await this.prisma.lessonProgress.findUnique({
      where: { userId_lessonId: { userId, lessonId } },
    });

    const duration = Math.max(1, lesson.videoDurationSec || 15);
    const requiredThreshold = Math.floor(duration * 0.95);

    if (!existing?.completed && (existing?.watchedSeconds ?? 0) < requiredThreshold) {
      throw new BadRequestException(
        `กรุณารับชมสื่อวิดีโอให้ครบก่อนจบการเรียนบทนี้ (รับชมแล้ว ${existing?.watchedSeconds ?? 0}/${duration} วินาที)`,
      );
    }

    await this.prisma.lessonProgress.upsert({
      where: { userId_lessonId: { userId, lessonId } },
      update: { completed: true, completedAt: existing?.completedAt ?? new Date() },
      create: {
        userId,
        lessonId,
        watchedSeconds: duration,
        completed: true,
        completedAt: new Date(),
      },
    });

    return this.getCourseDetail(courseId, userId);
  }
}
