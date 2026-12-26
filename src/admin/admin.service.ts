import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAnnouncementDto,
  CreateCourseDto,
  CreateLessonDto,
  CreateQuestionDto,
  UpdateCertificateStatusDto,
  UpdateCourseDto,
  UpdateLessonDto,
} from './dto/admin.dto';

function isPostgresDb(): boolean {
  const url = process.env.DATABASE_URL || '';
  return url.startsWith('postgres://') || url.startsWith('postgresql://');
}

function buildContainsFilter(q: string) {
  return isPostgresDb()
    ? ({ contains: q, mode: 'insensitive' } as unknown as Prisma.StringFilter)
    : { contains: q };
}

function safeRemoveLocalUpload(publicUrl?: string | null): void {
  if (!publicUrl || !publicUrl.startsWith('/uploads/')) return;
  const uploadsRoot = path.resolve(process.cwd(), 'uploads');
  const relativePath = publicUrl.replace(/^\/uploads\//, '');
  const resolved = path.resolve(uploadsRoot, relativePath);
  if (!resolved.startsWith(uploadsRoot + path.sep)) return;
  try {
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // Non-fatal cleanup error
  }
}

@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboardOverview() {
    const [
      totalUsers,
      totalCertificates,
      activeCertificates,
      revokedCertificates,
      totalAttempts,
      passedAttempts,
      recentLogs,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.certificate.count(),
      this.prisma.certificate.count({ where: { status: 'ACTIVE' } }),
      this.prisma.certificate.count({ where: { status: 'REVOKED' } }),
      this.prisma.examAttempt.count({ where: { status: 'COMPLETED' } }),
      this.prisma.examAttempt.count({ where: { status: 'COMPLETED', passed: true } }),
      this.prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 15,
        include: { user: { select: { username: true, firstName: true, lastName: true } } },
      }),
    ]);

    return {
      kpis: {
        totalUsers,
        totalCertificates,
        activeCertificates,
        revokedCertificates,
        totalAttempts,
        passRatePercent: totalAttempts === 0 ? 0 : Math.round((passedAttempts / totalAttempts) * 100),
      },
      recentLogs,
    };
  }

  async listCertificates(status?: string, search?: string, page = 1, limit = 10) {
    const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
    const safeLimit = Number.isFinite(limit) && limit >= 1 ? Math.min(50, Math.floor(limit)) : 10;
    const q = search?.trim();
    const now = new Date();

    const statusWhere: Prisma.CertificateWhereInput =
      status === 'EXPIRED'
        ? { status: 'ACTIVE', expiresAt: { lt: now } }
        : status === 'ACTIVE'
          ? { status: 'ACTIVE', expiresAt: { gte: now } }
          : status && status !== 'ALL'
            ? { status }
            : {};

    const where: Prisma.CertificateWhereInput = {
      ...statusWhere,
      ...(q
        ? {
            OR: [
              { certificateNo: buildContainsFilter(q) },
              { holderFullName: buildContainsFilter(q) },
              { holderOrganization: buildContainsFilter(q) },
            ],
          }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.certificate.findMany({
        where,
        orderBy: { issuedAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include: {
          course: { select: { code: true, title: true } },
          user: { select: { username: true, email: true, phone: true } },
        },
      }),
      this.prisma.certificate.count({ where }),
    ]);

    const items = rows.map((cert) => ({
      ...cert,
      status:
        cert.status === 'REVOKED'
          ? 'REVOKED'
          : cert.expiresAt < now
            ? 'EXPIRED'
            : 'ACTIVE',
    }));

    return {
      items,
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  async updateCertificateStatus(id: string, dto: UpdateCertificateStatusDto, adminUserId: string) {
    const existing = await this.prisma.certificate.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบใบรับรองที่ระบุ');
    }

    const updated = await this.prisma.certificate.update({
      where: { id },
      data: {
        status: dto.status,
        revokedReason: dto.status === 'REVOKED' ? dto.revokedReason || 'เพิกถอนโดยผู้ดูแลระบบ' : null,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: dto.status === 'REVOKED' ? 'CERTIFICATE_REVOKED' : 'CERTIFICATE_RESTORED',
        entityType: 'CERTIFICATE',
        entityId: id,
        detail: `${existing.certificateNo} -> ${dto.status}${dto.revokedReason ? ` (${dto.revokedReason})` : ''}`,
      },
    });

    return updated;
  }

  async createAnnouncement(dto: CreateAnnouncementDto, adminUserId: string) {
    const created = await this.prisma.announcement.create({
      data: {
        title: dto.title.trim(),
        summary: dto.summary.trim(),
        content: dto.content.trim(),
        category: dto.category,
        isPinned: Boolean(dto.isPinned),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'ANNOUNCEMENT_CREATED',
        entityType: 'ANNOUNCEMENT',
        entityId: created.id,
        detail: created.title,
      },
    });

    return created;
  }

  async deleteAnnouncement(id: string, adminUserId: string) {
    const existing = await this.prisma.announcement.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบข่าวประกาศ');
    }
    await this.prisma.announcement.delete({ where: { id } });
    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'ANNOUNCEMENT_DELETED',
        entityType: 'ANNOUNCEMENT',
        entityId: id,
        detail: existing.title,
      },
    });
    return { deleted: true, id };
  }

  async listQuestions(courseId?: string, search?: string, page = 1, limit = 10) {
    const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
    const safeLimit = Number.isFinite(limit) && limit >= 1 ? Math.min(50, Math.floor(limit)) : 10;
    const q = search?.trim();

    const where: Prisma.ExamQuestionWhereInput = {
      ...(courseId && courseId !== 'ALL' ? { courseId } : {}),
      ...(q ? { questionText: buildContainsFilter(q) } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.examQuestion.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include: { course: { select: { id: true, code: true, title: true } } },
      }),
      this.prisma.examQuestion.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        ...row,
        options: JSON.parse(row.optionsJson) as string[],
      })),
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  async createQuestion(dto: CreateQuestionDto, adminUserId: string) {
    const course = await this.prisma.course.findUnique({ where: { id: dto.courseId } });
    if (!course) {
      throw new NotFoundException('ไม่พบหลักสูตรที่เลือก');
    }

    const created = await this.prisma.examQuestion.create({
      data: {
        courseId: dto.courseId,
        questionText: dto.questionText.trim(),
        optionsJson: JSON.stringify(dto.options.map((o) => o.trim())),
        correctIndex: dto.correctIndex,
        explanation: dto.explanation?.trim() || null,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'QUESTION_CREATED',
        entityType: 'EXAM_QUESTION',
        entityId: created.id,
        detail: `Course ${course.code}`,
      },
    });

    return { ...created, options: JSON.parse(created.optionsJson) as string[] };
  }

  async deleteQuestion(id: string, adminUserId: string) {
    const existing = await this.prisma.examQuestion.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบข้อสอบ');
    }
    await this.prisma.examQuestion.delete({ where: { id } });
    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'QUESTION_DELETED',
        entityType: 'EXAM_QUESTION',
        entityId: id,
      },
    });
    return { deleted: true, id };
  }

  async listCoursesWithLessons() {
    return this.prisma.course.findMany({
      orderBy: { sortOrder: 'asc' },
      include: {
        lessons: {
          orderBy: { sortOrder: 'asc' },
        },
        _count: {
          select: { questions: true, certificates: true },
        },
      },
    });
  }

  async createCourse(dto: CreateCourseDto, adminUserId: string) {
    const normalizedCode = dto.code.trim().toUpperCase();
    const duplicate = await this.prisma.course.findUnique({ where: { code: normalizedCode } });
    if (duplicate) {
      throw new ConflictException(`รหัสหลักสูตร "${normalizedCode}" มีอยู่ในระบบแล้ว`);
    }

    const totalCourses = await this.prisma.course.count();
    const created = await this.prisma.course.create({
      data: {
        code: normalizedCode,
        title: dto.title.trim(),
        subtitle: dto.subtitle.trim(),
        description: dto.description.trim(),
        category: dto.category?.trim() || 'SYNTHESIZER_TYPE_2',
        durationMinutes: dto.durationMinutes ?? 60,
        passingScore: dto.passingScore ?? 80,
        examQuestionCount: dto.examQuestionCount ?? 10,
        examDurationMin: dto.examDurationMin ?? 30,
        isPublished: dto.isPublished ?? true,
        sortOrder: totalCourses + 1,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'COURSE_CREATED',
        entityType: 'COURSE',
        entityId: created.id,
        detail: `${created.code} — ${created.title}`,
      },
    });

    return created;
  }

  async updateCourse(courseId: string, dto: UpdateCourseDto, adminUserId: string) {
    const existing = await this.prisma.course.findUnique({ where: { id: courseId } });
    if (!existing) {
      throw new NotFoundException('ไม่พบหลักสูตรที่ระบุ');
    }

    const updated = await this.prisma.course.update({
      where: { id: courseId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.subtitle !== undefined ? { subtitle: dto.subtitle.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.category !== undefined ? { category: dto.category.trim() } : {}),
        ...(dto.durationMinutes !== undefined ? { durationMinutes: dto.durationMinutes } : {}),
        ...(dto.passingScore !== undefined ? { passingScore: dto.passingScore } : {}),
        ...(dto.examQuestionCount !== undefined ? { examQuestionCount: dto.examQuestionCount } : {}),
        ...(dto.examDurationMin !== undefined ? { examDurationMin: dto.examDurationMin } : {}),
        ...(dto.isPublished !== undefined ? { isPublished: dto.isPublished } : {}),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'COURSE_UPDATED',
        entityType: 'COURSE',
        entityId: courseId,
        detail: `${updated.code} — ${updated.title}`,
      },
    });

    return updated;
  }

  async deleteCourse(courseId: string, adminUserId: string) {
    const existing = await this.prisma.course.findUnique({
      where: { id: courseId },
      include: {
        lessons: { select: { videoUrl: true, thumbnailUrl: true } },
        _count: { select: { certificates: true, examAttempts: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException('ไม่พบหลักสูตรที่ระบุ');
    }

    // Prevent silent data loss of issued government certificates or exam history (BUG-003)
    if (existing._count.certificates > 0 || existing._count.examAttempts > 0) {
      throw new ConflictException(
        `ไม่สามารถลบหลักสูตร "${existing.code}" ได้ เนื่องจากมีใบรับรอง (${existing._count.certificates} ฉบับ) หรือประวัติการสอบ (${existing._count.examAttempts} รายการ) อยู่ในระบบ กรุณาแก้ไขเป็นสถานะไม่เผยแพร่ (Draft) แทน`,
      );
    }

    await this.prisma.course.delete({ where: { id: courseId } });

    // Clean up local uploaded media files associated with deleted course & its lessons
    safeRemoveLocalUpload(existing.thumbnailUrl);
    for (const l of existing.lessons) {
      safeRemoveLocalUpload(l.videoUrl);
      safeRemoveLocalUpload(l.thumbnailUrl);
    }

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'COURSE_DELETED',
        entityType: 'COURSE',
        entityId: courseId,
        detail: `${existing.code} — ${existing.title}`,
      },
    });

    return { deleted: true, id: courseId };
  }

  async createLesson(courseId: string, dto: CreateLessonDto, adminUserId: string) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      include: { lessons: { select: { sortOrder: true } } },
    });
    if (!course) {
      throw new NotFoundException('ไม่พบหลักสูตรที่ระบุ');
    }

    const maxOrder = course.lessons.reduce((m, l) => Math.max(m, l.sortOrder), 0);
    const created = await this.prisma.lesson.create({
      data: {
        courseId,
        title: dto.title.trim(),
        summary: dto.summary.trim(),
        content: dto.content.trim(),
        thumbnailUrl: dto.thumbnailUrl?.trim() || null,
        videoUrl: dto.videoUrl?.trim() || `mrtc-lecture://${course.code.toLowerCase()}-ch${maxOrder + 1}`,
        videoDurationSec: dto.videoDurationSec ?? 15,
        durationMinutes: dto.durationMinutes ?? 20,
        sortOrder: maxOrder + 1,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'LESSON_CREATED',
        entityType: 'LESSON',
        entityId: created.id,
        detail: `${course.code}: ${created.title}`,
      },
    });

    return created;
  }

  async updateLesson(lessonId: string, dto: UpdateLessonDto, adminUserId: string) {
    const existing = await this.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!existing) {
      throw new NotFoundException('ไม่พบบทเรียนที่ระบุ');
    }

    const updated = await this.prisma.lesson.update({
      where: { id: lessonId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.summary !== undefined ? { summary: dto.summary.trim() } : {}),
        ...(dto.content !== undefined ? { content: dto.content.trim() } : {}),
        ...(dto.thumbnailUrl !== undefined ? { thumbnailUrl: dto.thumbnailUrl.trim() || null } : {}),
        ...(dto.videoUrl !== undefined ? { videoUrl: dto.videoUrl.trim() } : {}),
        ...(dto.videoDurationSec !== undefined ? { videoDurationSec: dto.videoDurationSec } : {}),
        ...(dto.durationMinutes !== undefined ? { durationMinutes: dto.durationMinutes } : {}),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'LESSON_UPDATED',
        entityType: 'LESSON',
        entityId: lessonId,
        detail: `${updated.title} (${updated.videoUrl || 'no-video'})`,
      },
    });

    return updated;
  }

  async attachUploadedVideo(
    lessonId: string,
    publicVideoUrl: string,
    videoDurationSec: number | undefined,
    adminUserId: string,
  ) {
    const existing = await this.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!existing) {
      throw new NotFoundException('ไม่พบบทเรียนที่ระบุ');
    }

    const updated = await this.prisma.lesson.update({
      where: { id: lessonId },
      data: {
        videoUrl: publicVideoUrl,
        ...(videoDurationSec && videoDurationSec >= 5 ? { videoDurationSec } : {}),
      },
    });

    if (existing.videoUrl && existing.videoUrl !== publicVideoUrl) {
      safeRemoveLocalUpload(existing.videoUrl);
    }

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'LESSON_VIDEO_UPLOADED',
        entityType: 'LESSON',
        entityId: lessonId,
        detail: `Uploaded ${publicVideoUrl}`,
      },
    });

    return updated;
  }

  async attachCourseThumbnail(courseId: string, publicImageUrl: string, adminUserId: string) {
    const existing = await this.prisma.course.findUnique({ where: { id: courseId } });
    if (!existing) {
      throw new NotFoundException('ไม่พบหลักสูตรที่ระบุ');
    }

    const updated = await this.prisma.course.update({
      where: { id: courseId },
      data: { thumbnailUrl: publicImageUrl },
    });

    if (existing.thumbnailUrl && existing.thumbnailUrl !== publicImageUrl) {
      safeRemoveLocalUpload(existing.thumbnailUrl);
    }

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'COURSE_THUMBNAIL_UPLOADED',
        entityType: 'COURSE',
        entityId: courseId,
        detail: `${existing.code} -> ${publicImageUrl}`,
      },
    });

    return updated;
  }

  async attachLessonThumbnail(lessonId: string, publicImageUrl: string, adminUserId: string) {
    const existing = await this.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!existing) {
      throw new NotFoundException('ไม่พบบทเรียนที่ระบุ');
    }

    const updated = await this.prisma.lesson.update({
      where: { id: lessonId },
      data: { thumbnailUrl: publicImageUrl },
    });

    if (existing.thumbnailUrl && existing.thumbnailUrl !== publicImageUrl) {
      safeRemoveLocalUpload(existing.thumbnailUrl);
    }

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'LESSON_THUMBNAIL_UPLOADED',
        entityType: 'LESSON',
        entityId: lessonId,
        detail: `${existing.title} -> ${publicImageUrl}`,
      },
    });

    return updated;
  }

  async deleteLesson(lessonId: string, adminUserId: string) {
    const existing = await this.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!existing) {
      throw new NotFoundException('ไม่พบบทเรียนที่ระบุ');
    }

    await this.prisma.lesson.delete({ where: { id: lessonId } });
    safeRemoveLocalUpload(existing.videoUrl);
    safeRemoveLocalUpload(existing.thumbnailUrl);
    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'LESSON_DELETED',
        entityType: 'LESSON',
        entityId: lessonId,
        detail: existing.title,
      },
    });

    return { deleted: true, id: lessonId };
  }
}
