import { ConflictException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { PrismaService } from '../prisma/prisma.service';

describe('AdminService (Pagination, Safety Guards & Video Management)', () => {
  let service: AdminService;
  let prisma: jest.Mocked<any>;

  beforeEach(() => {
    prisma = {
      certificate: { findMany: jest.fn(), count: jest.fn() },
      course: { findUnique: jest.fn(), delete: jest.fn() },
      lesson: { findUnique: jest.fn(), update: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    service = new AdminService(prisma as unknown as PrismaService);
  });

  it('uses DB-level skip/take pagination and returns pagination metadata', async () => {
    prisma.certificate.findMany.mockResolvedValue([
      {
        id: 'c1',
        certificateNo: 'MRTC-2569-100001',
        status: 'ACTIVE',
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    ]);
    prisma.certificate.count.mockResolvedValue(25);

    const res = await service.listCertificates('ACTIVE', 'MRTC', 2, 10);

    expect(prisma.certificate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 10, take: 10 }),
    );
    expect(res.meta).toEqual({
      total: 25,
      page: 2,
      limit: 10,
      totalPages: 3,
    });
  });

  it('safely clamps NaN/negative pagination parameters to defaults instead of throwing 500 (BUG-006)', async () => {
    prisma.certificate.findMany.mockResolvedValue([]);
    prisma.certificate.count.mockResolvedValue(0);

    const res = await service.listCertificates('ALL', undefined, Number('abc'), Number('xyz'));
    expect(prisma.certificate.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 10 }),
    );
    expect(res.meta).toEqual({ total: 0, page: 1, limit: 10, totalPages: 1 });
  });

  it('blocks deleting a course that has issued certificates or exam attempts (BUG-003)', async () => {
    prisma.course.findUnique.mockResolvedValue({
      id: 'c1',
      code: 'MRTC-SYN-01',
      title: 'Synthesizer Course',
      lessons: [],
      _count: { certificates: 1, examAttempts: 2 },
    });

    await expect(service.deleteCourse('c1', 'admin1')).rejects.toThrow(ConflictException);
    expect(prisma.course.delete).not.toHaveBeenCalled();
  });

  it('attaches uploaded MP4 video URL to lesson and writes AuditLog', async () => {
    prisma.lesson.findUnique.mockResolvedValue({ id: 'l1', title: 'บทที่ 1', videoUrl: null });
    prisma.lesson.update.mockResolvedValue({
      id: 'l1',
      videoUrl: '/uploads/videos/demo.mp4',
      videoDurationSec: 45,
    });

    const updated = await service.attachUploadedVideo('l1', '/uploads/videos/demo.mp4', 45, 'admin1');
    expect(updated.videoUrl).toBe('/uploads/videos/demo.mp4');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'LESSON_VIDEO_UPLOADED', entityId: 'l1' }),
      }),
    );
  });
});
