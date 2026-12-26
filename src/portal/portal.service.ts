import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PortalService {
  constructor(private readonly prisma: PrismaService) {}

  async getHealth() {
    await this.prisma.$queryRaw`SELECT 1`;
    return {
      status: 'ok',
      service: 'mrtc-api',
      database: 'connected',
      timestamp: new Date().toISOString(),
    };
  }

  async getPublicStats() {
    const [totalUsers, totalCourses, totalCertificates, passedExams] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.course.count({ where: { isPublished: true } }),
      this.prisma.certificate.count({ where: { status: 'ACTIVE' } }),
      this.prisma.examAttempt.count({ where: { passed: true } }),
    ]);

    return {
      totalUsers,
      totalCourses,
      totalCertificates,
      passedExams,
    };
  }

  async getAnnouncements(category?: string) {
    return this.prisma.announcement.findMany({
      where: {
        isPublished: true,
        ...(category && category !== 'ALL' ? { category } : {}),
      },
      orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }],
    });
  }

  async getKnowledgeArticles(category?: string, search?: string) {
    const articles = await this.prisma.knowledgeArticle.findMany({
      where: {
        isPublished: true,
        ...(category && category !== 'ALL' ? { category } : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });

    if (!search?.trim()) {
      return articles;
    }

    const q = search.trim().toLowerCase();
    return articles.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.summary.toLowerCase().includes(q) ||
        a.content.toLowerCase().includes(q),
    );
  }

  async getKnowledgeArticleBySlug(slug: string) {
    const article = await this.prisma.knowledgeArticle.findUnique({ where: { slug } });
    if (!article || !article.isPublished) {
      throw new NotFoundException('ไม่พบบทความในคลังความรู้');
    }
    return article;
  }
}
