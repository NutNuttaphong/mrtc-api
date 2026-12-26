import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CoursesService } from './courses.service';
import { PrismaService } from '../prisma/prisma.service';

describe('CoursesService (Video Watch Anti-Cheat & Draft Guard)', () => {
  let service: CoursesService;
  let prisma: jest.Mocked<any>;

  beforeEach(() => {
    prisma = {
      course: { findUnique: jest.fn(), findMany: jest.fn() },
      lesson: { findFirst: jest.fn() },
      lessonProgress: { findUnique: jest.fn(), upsert: jest.fn(), findMany: jest.fn() },
      examAttempt: { findMany: jest.fn() },
      certificate: { findFirst: jest.fn(), findMany: jest.fn() },
    };
    service = new CoursesService(prisma as unknown as PrismaService);
  });

  it('blocks access to unpublished draft courses (BUG-004)', async () => {
    prisma.course.findUnique.mockResolvedValue({ id: 'draft1', isPublished: false, lessons: [] });
    await expect(service.getCourseDetail('draft1', 'u1')).rejects.toThrow(NotFoundException);
  });

  it('rejects manual lesson completion when video has not been watched to 95%', async () => {
    prisma.lesson.findFirst.mockResolvedValue({
      id: 'l1',
      courseId: 'c1',
      videoDurationSec: 20,
    });
    prisma.lessonProgress.findUnique.mockResolvedValue({
      watchedSeconds: 5,
      completed: false,
    });

    await expect(service.completeLesson('c1', 'l1', 'u1')).rejects.toThrow(BadRequestException);
  });

  it('caps first heartbeat jump from 0s to 15s at 3s and ignores rapid <1s spam bursts (BUG-002)', async () => {
    prisma.lesson.findFirst.mockResolvedValue({
      id: 'l1',
      courseId: 'c1',
      videoDurationSec: 15,
    });
    prisma.lessonProgress.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
      watchedSeconds: 3,
      lastHeartbeatAt: new Date(Date.now() - 50), // 50ms ago — rapid spam burst!
      completed: false,
      completedAt: null,
    });
    prisma.lessonProgress.upsert.mockResolvedValue({});
    prisma.course.findUnique.mockResolvedValue({
      id: 'c1',
      isPublished: true,
      lessons: [{ id: 'l1', sortOrder: 1, videoDurationSec: 15 }],
      _count: { questions: 10 },
    });
    prisma.lessonProgress.findMany.mockResolvedValue([
      { lessonId: 'l1', completed: false, watchedSeconds: 3 },
    ]);
    prisma.examAttempt.findMany.mockResolvedValue([]);
    prisma.certificate.findFirst.mockResolvedValue(null);

    // Call 1: capped at 3s
    const d1 = await service.updateLessonProgress('c1', 'l1', 'u1', 15);
    expect(prisma.lessonProgress.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ watchedSeconds: 3, completed: false }),
      }),
    );
    expect(d1.progress.eligibleForExam).toBe(false);

    // Call 2 (50ms later): completely ignored (upsert NOT called a second time!)
    await service.updateLessonProgress('c1', 'l1', 'u1', 15);
    expect(prisma.lessonProgress.upsert).toHaveBeenCalledTimes(1);
  });

  it('marks lesson completed when real elapsed wall-clock time confirms watching', async () => {
    prisma.lesson.findFirst.mockResolvedValue({
      id: 'l1',
      courseId: 'c1',
      videoDurationSec: 15,
    });
    prisma.lessonProgress.findUnique.mockResolvedValue({
      watchedSeconds: 10,
      lastHeartbeatAt: new Date(Date.now() - 5200), // >5 seconds ago
      completed: false,
      completedAt: null,
    });
    prisma.lessonProgress.upsert.mockResolvedValue({});
    prisma.course.findUnique.mockResolvedValue({
      id: 'c1',
      isPublished: true,
      lessons: [{ id: 'l1', sortOrder: 1, videoDurationSec: 15 }],
      _count: { questions: 10 },
    });
    prisma.lessonProgress.findMany.mockResolvedValue([
      { lessonId: 'l1', completed: true, watchedSeconds: 15 },
    ]);
    prisma.examAttempt.findMany.mockResolvedValue([]);
    prisma.certificate.findFirst.mockResolvedValue(null);

    const detail = await service.updateLessonProgress('c1', 'l1', 'u1', 15);

    expect(prisma.lessonProgress.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ watchedSeconds: 15, completed: true }),
      }),
    );
    expect(detail.progress.eligibleForExam).toBe(true);
  });
});
