import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ExamsService } from './exams.service';
import { PrismaService } from '../prisma/prisma.service';

describe('ExamsService', () => {
  let service: ExamsService;
  let prisma: jest.Mocked<any>;

  beforeEach(() => {
    prisma = {
      course: { findUnique: jest.fn() },
      lessonProgress: { count: jest.fn() },
      examAttempt: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findMany: jest.fn(),
      },
      examQuestion: { findMany: jest.fn() },
      certificate: { findFirst: jest.fn(), create: jest.fn() },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn((cb: (tx: any) => Promise<any>) => cb(prisma)),
    };

    service = new ExamsService(prisma as unknown as PrismaService);
  });

  it('blocks exam start on unpublished draft courses (BUG-004)', async () => {
    prisma.course.findUnique.mockResolvedValue({
      id: 'draft1',
      isPublished: false,
      lessons: [{ id: 'l1' }],
      questions: [{ id: 'q1' }],
    });
    await expect(service.startExam('draft1', 'u1')).rejects.toThrow(NotFoundException);
  });

  it('rejects exam start on 0-lesson courses (BUG-011)', async () => {
    prisma.course.findUnique.mockResolvedValue({
      id: 'c0',
      isPublished: true,
      lessons: [],
      questions: [{ id: 'q1' }],
    });
    await expect(service.startExam('c0', 'u1')).rejects.toThrow(BadRequestException);
  });

  it('rejects exam start when trainee has not finished all lessons', async () => {
    prisma.course.findUnique.mockResolvedValue({
      id: 'c1',
      code: 'MRTC-SYN-01',
      title: 'Synthesizer Course',
      isPublished: true,
      passingScore: 80,
      examQuestionCount: 10,
      examDurationMin: 30,
      lessons: [{ id: 'l1' }, { id: 'l2' }],
      questions: [{ id: 'q1', questionText: 'Q1', optionsJson: '["A","B","C","D"]' }],
    });
    prisma.lessonProgress.count.mockResolvedValue(1);

    await expect(service.startExam('c1', 'u1')).rejects.toThrow(BadRequestException);
  });

  it('resumes an existing unexpired IN_PROGRESS exam attempt with saved answers', async () => {
    prisma.course.findUnique.mockResolvedValue({
      id: 'c1',
      code: 'MRTC-SYN-01',
      title: 'Synthesizer Course',
      isPublished: true,
      passingScore: 80,
      examQuestionCount: 10,
      examDurationMin: 30,
      lessons: [{ id: 'l1' }],
      questions: [{ id: 'q1', questionText: 'Q1', optionsJson: '["A","B","C","D"]' }],
    });
    prisma.lessonProgress.count.mockResolvedValue(1);
    prisma.examAttempt.findFirst.mockResolvedValue({
      id: 'att-existing',
      questionIdsJson: JSON.stringify(['q1']),
      answersJson: JSON.stringify({ q1: 2 }),
      startedAt: new Date(Date.now() - 60_000),
      status: 'IN_PROGRESS',
    });

    const resumed = await service.startExam('c1', 'u1');
    expect(resumed.resumed).toBe(true);
    expect(resumed.attemptId).toBe('att-existing');
    expect(resumed.savedAnswers).toEqual({ q1: 2 });
    expect(prisma.examAttempt.create).not.toHaveBeenCalled();
  });

  it('grades exam atomically in transaction and auto-issues certificate when score >= passingScore', async () => {
    prisma.examAttempt.findUnique.mockResolvedValue({
      id: 'att1',
      userId: 'u1',
      courseId: 'c1',
      questionIdsJson: JSON.stringify(['q1', 'q2']),
      status: 'IN_PROGRESS',
      startedAt: new Date(),
      course: { id: 'c1', code: 'MRTC-SYN-01', title: 'Synthesizer Course', passingScore: 80, examDurationMin: 30 },
      user: {
        id: 'u1',
        prefix: 'นาย',
        firstName: 'สมชาย',
        lastName: 'ใจดี',
        citizenId: '1100501234567',
        organization: 'สน.ปทุมวัน',
      },
    });
    prisma.examQuestion.findMany.mockResolvedValue([
      { id: 'q1', questionText: 'Q1', optionsJson: '["A","B","C","D"]', correctIndex: 1, explanation: 'Exp1' },
      { id: 'q2', questionText: 'Q2', optionsJson: '["A","B","C","D"]', correctIndex: 2, explanation: 'Exp2' },
    ]);
    prisma.examAttempt.updateMany.mockResolvedValue({ count: 1 });
    prisma.certificate.findFirst.mockResolvedValue(null);
    prisma.certificate.create.mockResolvedValue({
      id: 'cert1',
      certificateNo: 'MRTC-2569-999999',
      status: 'ACTIVE',
    });

    const result = await service.submitExam('att1', 'u1', { answers: { q1: 1, q2: 2 } });

    expect(result.passed).toBe(true);
    expect(result.scorePercent).toBe(100);
    expect(result.certificate).toBeTruthy();
    expect(prisma.examAttempt.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'att1', status: 'IN_PROGRESS' } }),
    );
    expect(prisma.certificate.create).toHaveBeenCalledTimes(1);
  });

  it('rejects concurrent double-submit when atomic claim count is 0 (BUG-007)', async () => {
    prisma.examAttempt.findUnique.mockResolvedValue({
      id: 'att-race',
      userId: 'u1',
      courseId: 'c1',
      questionIdsJson: JSON.stringify(['q1']),
      status: 'IN_PROGRESS',
      startedAt: new Date(),
      course: { id: 'c1', code: 'MRTC-SYN-01', title: 'Course', passingScore: 80, examDurationMin: 30 },
      user: { id: 'u1' },
    });
    prisma.examQuestion.findMany.mockResolvedValue([
      { id: 'q1', questionText: 'Q1', optionsJson: '["A","B","C","D"]', correctIndex: 0 },
    ]);
    prisma.examAttempt.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.submitExam('att-race', 'u1', { answers: { q1: 0 } })).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.certificate.create).not.toHaveBeenCalled();
  });

  it('rejects exam submission past server-side time limit', async () => {
    prisma.examAttempt.findUnique.mockResolvedValue({
      id: 'att-expired',
      userId: 'u1',
      courseId: 'c1',
      status: 'IN_PROGRESS',
      startedAt: new Date(Date.now() - 40 * 60 * 1000),
      course: { id: 'c1', examDurationMin: 30, passingScore: 80 },
      user: { id: 'u1' },
    });
    prisma.examAttempt.update.mockResolvedValue({});

    await expect(service.submitExam('att-expired', 'u1', { answers: {} })).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.examAttempt.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'EXPIRED' }) }),
    );
  });

  it('forbids submitting another user exam attempt', async () => {
    prisma.examAttempt.findUnique.mockResolvedValue({
      id: 'att1',
      userId: 'owner-user',
      status: 'IN_PROGRESS',
    });

    await expect(service.submitExam('att1', 'other-user', { answers: {} })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('enforces failed-attempt cooldown and 24h max daily attempt limit', async () => {
    prisma.course.findUnique.mockResolvedValue({
      id: 'c1',
      code: 'MRTC-SYN-01',
      title: 'Synthesizer Course',
      isPublished: true,
      passingScore: 80,
      examQuestionCount: 10,
      examDurationMin: 30,
      lessons: [{ id: 'l1' }],
      questions: [{ id: 'q1', questionText: 'Q1', optionsJson: '["A","B","C","D"]' }],
    });
    prisma.lessonProgress.count.mockResolvedValue(1);
    prisma.examAttempt.findFirst.mockResolvedValue(null);

    // 1. Cooldown active (failed 2 minutes ago)
    prisma.examAttempt.findMany.mockResolvedValue([
      { id: 'f1', passed: false, submittedAt: new Date(Date.now() - 2 * 60_000) },
    ]);
    await expect(service.startExam('c1', 'u1')).rejects.toThrow(/ระยะพักระหว่างรอบ/);

    // 2. Daily max attempts reached (3 completed in last 24h)
    prisma.examAttempt.findMany.mockResolvedValue([
      { id: 'a1', passed: false, submittedAt: new Date(Date.now() - 60 * 60_000) },
      { id: 'a2', passed: false, submittedAt: new Date(Date.now() - 120 * 60_000) },
      { id: 'a3', passed: false, submittedAt: new Date(Date.now() - 180 * 60_000) },
    ]);
    await expect(service.startExam('c1', 'u1')).rejects.toThrow(/ครบ 3 ครั้งภายใน 24 ชั่วโมง/);
  });

  it('grades shuffled options accurately by mapping displayed choice index back to original DB index', async () => {
    // Original DB correctIndex is 1 ("B"). Displayed order is [2, 3, 1, 0] -> ["C", "D", "B", "A"]
    // So displayed index 2 corresponds to original index 1 ("B") = CORRECT!
    prisma.examAttempt.findUnique.mockResolvedValue({
      id: 'att-shuf',
      userId: 'u1',
      courseId: 'c1',
      questionIdsJson: JSON.stringify([{ id: 'q1', order: [2, 3, 1, 0] }]),
      status: 'IN_PROGRESS',
      startedAt: new Date(),
      course: { id: 'c1', code: 'MRTC-SYN-01', title: 'Course', passingScore: 80, examDurationMin: 30 },
      user: {
        id: 'u1',
        prefix: 'นาย',
        firstName: 'สมชาย',
        lastName: 'ใจดี',
        citizenId: '1100501234567',
        organization: 'สน.ปทุมวัน',
      },
    });
    prisma.examQuestion.findMany.mockResolvedValue([
      { id: 'q1', questionText: 'Q1', optionsJson: '["A","B","C","D"]', correctIndex: 1, explanation: 'B is right' },
    ]);
    prisma.examAttempt.updateMany.mockResolvedValue({ count: 1 });
    prisma.certificate.findFirst.mockResolvedValue({ id: 'existing-cert', certificateNo: 'MRTC-2569-100001' });

    const res = await service.submitExam('att-shuf', 'u1', { answers: { q1: 2 } });

    expect(res.passed).toBe(true);
    expect(res.scorePercent).toBe(100);
    expect(res.review[0].options).toEqual(['C', 'D', 'B', 'A']);
    expect(res.review[0].selectedIndex).toBe(2);
    expect(res.review[0].correctIndex).toBe(2);
    expect(res.review[0].isCorrect).toBe(true);
  });
});
