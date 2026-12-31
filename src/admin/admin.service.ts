import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { maskCitizenId } from '../common/utils/citizen-id.util';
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

function escapeCsvCell(raw: unknown): string {
  const str = String(raw ?? '').replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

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

  async updateAnnouncement(id: string, dto: UpdateAnnouncementDto, adminUserId: string) {
    const existing = await this.prisma.announcement.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบข่าวประกาศ');
    }

    const updated = await this.prisma.announcement.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.summary !== undefined ? { summary: dto.summary } : {}),
        ...(dto.content !== undefined ? { content: dto.content } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.isPinned !== undefined ? { isPinned: dto.isPinned } : {}),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'ANNOUNCEMENT_UPDATED',
        entityType: 'ANNOUNCEMENT',
        entityId: id,
        detail: updated.title,
      },
    });

    return updated;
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
        examSetName: dto.examSetName?.trim() || 'ชุดที่ 1',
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

  async listQuestionSets(courseId?: string, search?: string) {
    const where: Prisma.ExamQuestionWhereInput = {
      ...(courseId && courseId !== 'ALL' ? { courseId } : {}),
    };

    const rows = await this.prisma.examQuestion.findMany({
      where,
      orderBy: [{ courseId: 'asc' }, { examSetName: 'asc' }, { createdAt: 'desc' }],
      include: { course: { select: { id: true, code: true, title: true } } },
    });

    const map = new Map<
      string,
      {
        courseId: string;
        courseCode: string;
        courseTitle: string;
        examSetName: string;
        totalQuestions: number;
        activeQuestions: number;
        latestUpdatedAt: Date;
      }
    >();

    for (const r of rows) {
      const setName = r.examSetName || 'ชุดที่ 1';
      const key = `${r.courseId}::${setName}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          courseId: r.courseId,
          courseCode: r.course.code,
          courseTitle: r.course.title,
          examSetName: setName,
          totalQuestions: 1,
          activeQuestions: r.isActive ? 1 : 0,
          latestUpdatedAt: r.updatedAt,
        });
      } else {
        existing.totalQuestions += 1;
        if (r.isActive) existing.activeQuestions += 1;
        if (r.updatedAt > existing.latestUpdatedAt) {
          existing.latestUpdatedAt = r.updatedAt;
        }
      }
    }

    const q = search?.trim().toLowerCase();
    const list = Array.from(map.values()).filter((item) => {
      if (!q) return true;
      return (
        item.examSetName.toLowerCase().includes(q) ||
        item.courseCode.toLowerCase().includes(q) ||
        item.courseTitle.toLowerCase().includes(q)
      );
    });

    return list;
  }

  async getQuestionSetItems(courseId: string, setName: string) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, code: true, title: true, examQuestionCount: true, passingScore: true },
    });
    if (!course) {
      throw new NotFoundException('ไม่พบหลักสูตรที่ระบุ');
    }

    const normalizedSet = setName.trim() || 'ชุดที่ 1';
    const items = await this.prisma.examQuestion.findMany({
      where: { courseId, examSetName: normalizedSet },
      orderBy: { createdAt: 'asc' },
    });

    return {
      course,
      examSetName: normalizedSet,
      items: items.map((q) => ({
        ...q,
        options: JSON.parse(q.optionsJson) as string[],
      })),
    };
  }

  async toggleQuestionSet(courseId: string, dto: ToggleQuestionSetDto, adminUserId: string) {
    const result = await this.prisma.examQuestion.updateMany({
      where: { courseId, examSetName: dto.examSetName },
      data: { isActive: dto.isActive },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'QUESTION_SET_TOGGLED',
        entityType: 'EXAM_QUESTION',
        entityId: courseId,
        detail: `${dto.examSetName} -> isActive=${dto.isActive} (${result.count} questions)`,
      },
    });

    return { updatedCount: result.count, examSetName: dto.examSetName, isActive: dto.isActive };
  }

  async deleteQuestionSet(courseId: string, setName: string, adminUserId: string) {
    const normalizedSet = setName.trim();
    if (!normalizedSet) {
      throw new BadRequestException('กรุณาระบุชื่อชุดข้อสอบที่ต้องการลบ');
    }

    const result = await this.prisma.examQuestion.deleteMany({
      where: { courseId, examSetName: normalizedSet },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'QUESTION_SET_DELETED',
        entityType: 'EXAM_QUESTION',
        entityId: courseId,
        detail: `Deleted set "${normalizedSet}" (${result.count} questions)`,
      },
    });

    return { deletedCount: result.count, examSetName: normalizedSet };
  }

  async listCoursesWithLessons() {
    const courses = await this.prisma.course.findMany({
      orderBy: { sortOrder: 'asc' },
      include: {
        lessons: {
          orderBy: { sortOrder: 'asc' },
        },
        questions: {
          select: { id: true, isActive: true },
        },
        _count: {
          select: { questions: true, certificates: true },
        },
      },
    });

    return courses.map(({ questions, ...course }) => ({
      ...course,
      activeQuestionCount: questions.filter((q) => q.isActive).length,
    }));
  }

  async getCourseQuestionSet(courseId: string) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: {
        id: true,
        code: true,
        title: true,
        examQuestionCount: true,
        passingScore: true,
        examDurationMin: true,
      },
    });
    if (!course) {
      throw new NotFoundException('ไม่พบหลักสูตรที่ระบุ');
    }

    const [courseQuestions, otherQuestions] = await Promise.all([
      this.prisma.examQuestion.findMany({
        where: { courseId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.examQuestion.findMany({
        where: { courseId: { not: courseId } },
        orderBy: { createdAt: 'desc' },
        include: { course: { select: { id: true, code: true, title: true } } },
      }),
    ]);

    return {
      course,
      courseQuestions: courseQuestions.map((q) => ({
        ...q,
        options: JSON.parse(q.optionsJson) as string[],
      })),
      otherCourseQuestions: otherQuestions.map((q) => ({
        ...q,
        options: JSON.parse(q.optionsJson) as string[],
      })),
    };
  }

  async updateCourseQuestionSet(
    courseId: string,
    dto: UpdateCourseQuestionSetDto,
    adminUserId: string,
  ) {
    const course = await this.prisma.course.findUnique({ where: { id: courseId } });
    if (!course) {
      throw new NotFoundException('ไม่พบหลักสูตรที่ระบุ');
    }

    const activeSet = new Set(dto.activeQuestionIds || []);
    const importIds = Array.from(new Set(dto.importQuestionIds || []));

    await this.prisma.$transaction(async (tx) => {
      // 1. Toggle isActive on all existing questions in this course
      const existingInCourse = await tx.examQuestion.findMany({
        where: { courseId },
        select: { id: true },
      });

      const toActivate = existingInCourse.filter((q) => activeSet.has(q.id)).map((q) => q.id);
      const toDeactivate = existingInCourse.filter((q) => !activeSet.has(q.id)).map((q) => q.id);

      if (toActivate.length > 0) {
        await tx.examQuestion.updateMany({
          where: { id: { in: toActivate }, courseId },
          data: { isActive: true },
        });
      }
      if (toDeactivate.length > 0) {
        await tx.examQuestion.updateMany({
          where: { id: { in: toDeactivate }, courseId },
          data: { isActive: false },
        });
      }

      // 2. Clone selected questions from other courses into this course as active questions
      if (importIds.length > 0) {
        const sourceQuestions = await tx.examQuestion.findMany({
          where: { id: { in: importIds }, courseId: { not: courseId } },
        });
        if (sourceQuestions.length > 0) {
          await tx.examQuestion.createMany({
            data: sourceQuestions.map((sq) => ({
              courseId,
              questionText: sq.questionText,
              optionsJson: sq.optionsJson,
              correctIndex: sq.correctIndex,
              explanation: sq.explanation,
              isActive: true,
            })),
          });
        }
      }

      // 3. Optionally update exam settings on the course
      if (
        dto.examQuestionCount !== undefined ||
        dto.passingScore !== undefined ||
        dto.examDurationMin !== undefined
      ) {
        await tx.course.update({
          where: { id: courseId },
          data: {
            ...(dto.examQuestionCount !== undefined
              ? { examQuestionCount: dto.examQuestionCount }
              : {}),
            ...(dto.passingScore !== undefined ? { passingScore: dto.passingScore } : {}),
            ...(dto.examDurationMin !== undefined ? { examDurationMin: dto.examDurationMin } : {}),
          },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: adminUserId,
          action: 'COURSE_EXAM_SET_UPDATED',
          entityType: 'COURSE',
          entityId: courseId,
          detail: `${course.code}: active=${toActivate.length}, imported=${importIds.length}`,
        },
      });
    });

    return this.getCourseQuestionSet(courseId);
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

  async exportCertificatesCsv(status?: string, search?: string): Promise<string> {
    const where: Prisma.CertificateWhereInput = {};
    if (status && status !== 'ALL') {
      where.status = status;
    }
    if (search && search.trim()) {
      const q = search.trim();
      where.OR = [
        { certificateNo: buildContainsFilter(q) },
        { holderFullName: buildContainsFilter(q) },
        { holderOrganization: buildContainsFilter(q) },
      ];
    }

    const rows = await this.prisma.certificate.findMany({
      where,
      orderBy: { issuedAt: 'desc' },
      include: { course: { select: { code: true, title: true } } },
    });

    const header = [
      'เลขที่ใบรับรอง',
      'ชื่อ-นามสกุลผู้รับรอง',
      'เลขประจำตัวประชาชน (PDPA)',
      'สังกัด/หน่วยงาน',
      'รหัสหลักสูตร',
      'ชื่อหลักสูตร',
      'คะแนนสอบ (%)',
      'สถานะ',
      'วันที่ออกใบรับรอง',
      'วันหมดอายุ',
      'Verification Hash',
    ];

    const lines = [
      header.map(escapeCsvCell).join(','),
      ...rows.map((r) =>
        [
          r.certificateNo,
          r.holderFullName,
          r.holderCitizenIdMask,
          r.holderOrganization,
          r.course?.code || '',
          r.course?.title || '',
          r.scorePercent,
          r.status,
          r.issuedAt.toISOString().slice(0, 10),
          r.expiresAt.toISOString().slice(0, 10),
          r.verificationHash,
        ]
          .map(escapeCsvCell)
          .join(','),
      ),
    ];

    return `\uFEFF${lines.join('\r\n')}`;
  }

  async listUsers(search?: string, role?: string, page = 1, limit = 15) {
    const safePage = Math.max(1, Number.isFinite(page) ? Math.floor(page) : 1);
    const safeLimit = Math.min(50, Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : 15));

    const where: Prisma.UserWhereInput = {};
    if (role && role !== 'ALL') {
      where.role = role;
    }
    if (search && search.trim()) {
      const q = search.trim();
      where.OR = [
        { username: buildContainsFilter(q) },
        { firstName: buildContainsFilter(q) },
        { lastName: buildContainsFilter(q) },
        { email: buildContainsFilter(q) },
        { organization: buildContainsFilter(q) },
      ];
    }

    const [total, items] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include: {
          _count: { select: { certificates: true, examAttempts: true, radioEquipments: true } },
        },
      }),
    ]);

    return {
      items: items.map((u) => ({
        id: u.id,
        username: u.username,
        fullName: `${u.prefix}${u.firstName} ${u.lastName}`,
        citizenIdMask: maskCitizenId(u.citizenId),
        email: u.email,
        phone: u.phone,
        avatarUrl: u.avatarUrl ?? null,
        organization: u.organization,
        agencyType: u.agencyType,
        role: u.role,
        authMethod: u.authMethod,
        isSuspended: u.isSuspended,
        createdAt: u.createdAt,
        counts: u._count,
      })),
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  async updateUserAccess(targetUserId: string, dto: UpdateUserAccessDto, adminUserId: string) {
    if (targetUserId === adminUserId) {
      throw new BadRequestException('ไม่สามารถแก้ไขสิทธิ์หรือระงับบัญชีของตนเองได้');
    }

    const existing = await this.prisma.user.findUnique({ where: { id: targetUserId } });
    if (!existing) {
      throw new NotFoundException('ไม่พบบัญชีผู้ใช้งานที่ระบุ');
    }

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: {
        ...(dto.role !== undefined ? { role: dto.role } : {}),
        ...(dto.isSuspended !== undefined ? { isSuspended: dto.isSuspended } : {}),
        tokenVersion: { increment: 1 },
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'USER_ACCESS_UPDATED',
        entityType: 'USER',
        entityId: targetUserId,
        detail: `${updated.username} role=${updated.role} suspended=${updated.isSuspended}`,
      },
    });

    return {
      id: updated.id,
      username: updated.username,
      role: updated.role,
      isSuspended: updated.isSuspended,
    };
  }

  async listRadioEquipments(status?: string, search?: string, page = 1, limit = 15) {
    const safePage = Math.max(1, Number.isFinite(page) ? Math.floor(page) : 1);
    const safeLimit = Math.min(50, Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : 15));

    const where: Prisma.RadioEquipmentWhereInput = {};
    if (status && status !== 'ALL') {
      where.status = status;
    }
    if (search && search.trim()) {
      const q = search.trim();
      where.OR = [
        { brand: buildContainsFilter(q) },
        { model: buildContainsFilter(q) },
        { serialNumber: buildContainsFilter(q) },
        { nbtcNumber: buildContainsFilter(q) },
        { networkName: buildContainsFilter(q) },
      ];
    }

    const [total, items] = await Promise.all([
      this.prisma.radioEquipment.count({ where }),
      this.prisma.radioEquipment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        include: {
          user: {
            select: {
              id: true,
              username: true,
              prefix: true,
              firstName: true,
              lastName: true,
              organization: true,
            },
          },
        },
      }),
    ]);

    return {
      items: items.map((r) => ({
        ...r,
        ownerFullName: `${r.user.prefix}${r.user.firstName} ${r.user.lastName}`,
        ownerUsername: r.user.username,
        ownerOrganization: r.user.organization,
      })),
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  async reviewRadioEquipment(id: string, dto: ReviewRadioEquipmentDto, adminUserId: string) {
    const existing = await this.prisma.radioEquipment.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบคำขอลงทะเบียนเครื่องวิทยุสื่อสาร');
    }

    const updated = await this.prisma.radioEquipment.update({
      where: { id },
      data: {
        status: dto.status,
        officerRemark: dto.officerRemark || null,
        reviewedBy: adminUserId,
        reviewedAt: new Date(),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: dto.status === 'APPROVED' ? 'RADIO_EQUIPMENT_APPROVED' : 'RADIO_EQUIPMENT_REJECTED',
        entityType: 'RADIO_EQUIPMENT',
        entityId: id,
        detail: `${existing.brand} ${existing.model} (NBTC: ${existing.nbtcNumber}) -> ${dto.status}`,
      },
    });

    return updated;
  }

  async listKnowledgeArticles() {
    return this.prisma.knowledgeArticle.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async createKnowledgeArticle(dto: CreateKnowledgeArticleDto, adminUserId: string) {
    const slug = `kb-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const count = await this.prisma.knowledgeArticle.count();

    const created = await this.prisma.knowledgeArticle.create({
      data: {
        slug,
        title: dto.title,
        summary: dto.summary,
        content: dto.content,
        category: dto.category,
        sortOrder: count + 1,
        isPublished: true,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'KNOWLEDGE_CREATED',
        entityType: 'KNOWLEDGE',
        entityId: created.id,
        detail: created.title,
      },
    });

    return created;
  }

  async updateKnowledgeArticle(
    id: string,
    dto: UpdateKnowledgeArticleDto,
    adminUserId: string,
  ) {
    const existing = await this.prisma.knowledgeArticle.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบบทความคลังความรู้ที่ระบุ');
    }

    const updated = await this.prisma.knowledgeArticle.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.summary !== undefined ? { summary: dto.summary } : {}),
        ...(dto.content !== undefined ? { content: dto.content } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'KNOWLEDGE_UPDATED',
        entityType: 'KNOWLEDGE',
        entityId: id,
        detail: updated.title,
      },
    });

    return updated;
  }

  async deleteKnowledgeArticle(id: string, adminUserId: string) {
    const existing = await this.prisma.knowledgeArticle.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบบทความคลังความรู้ที่ระบุ');
    }

    await this.prisma.knowledgeArticle.delete({ where: { id } });
    await this.prisma.auditLog.create({
      data: {
        userId: adminUserId,
        action: 'KNOWLEDGE_DELETED',
        entityType: 'KNOWLEDGE',
        entityId: id,
        detail: existing.title,
      },
    });

    return { deleted: true, id };
  }
}
