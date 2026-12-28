import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';

const EXPIRING_SOON_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class CertificatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  private resolveEffectiveStatus(status: string, expiresAt: Date): string {
    if (status === 'REVOKED') return 'REVOKED';
    if (expiresAt < new Date()) return 'EXPIRED';
    return 'ACTIVE';
  }

  private computeRenewalMeta(effectiveStatus: string, expiresAt: Date) {
    const daysUntilExpiry = Math.ceil((expiresAt.getTime() - Date.now()) / DAY_MS);
    let renewalStatus: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'REVOKED' = 'VALID';
    if (effectiveStatus === 'REVOKED') {
      renewalStatus = 'REVOKED';
    } else if (effectiveStatus === 'EXPIRED' || daysUntilExpiry <= 0) {
      renewalStatus = 'EXPIRED';
    } else if (daysUntilExpiry <= EXPIRING_SOON_DAYS) {
      renewalStatus = 'EXPIRING_SOON';
    }
    return { daysUntilExpiry, renewalStatus };
  }

  async getMyCertificates(userId: string) {
    const certs = await this.prisma.certificate.findMany({
      where: { userId },
      orderBy: { issuedAt: 'desc' },
      include: {
        course: { select: { id: true, code: true, title: true, subtitle: true } },
      },
    });

    return certs.map((cert) => {
      const status = this.resolveEffectiveStatus(cert.status, cert.expiresAt);
      return this.attachVerifyUrl({
        ...cert,
        status,
        ...this.computeRenewalMeta(status, cert.expiresAt),
      });
    });
  }

  async getCertificateById(id: string, userId: string, role: string) {
    const cert = await this.prisma.certificate.findUnique({
      where: { id },
      include: {
        course: { select: { id: true, code: true, title: true, subtitle: true, durationMinutes: true } },
      },
    });

    if (!cert) {
      throw new NotFoundException('ไม่พบใบรับรองที่ระบุ');
    }

    if (cert.userId !== userId && role !== 'ADMIN' && role !== 'OFFICER') {
      throw new ForbiddenException('ไม่มีสิทธิ์เข้าถึงใบรับรองของผู้ใช้อื่น');
    }

    const status = this.resolveEffectiveStatus(cert.status, cert.expiresAt);
    return this.attachVerifyUrl({
      ...cert,
      status,
      ...this.computeRenewalMeta(status, cert.expiresAt),
    });
  }

  async verifyPublic(code: string) {
    const normalized = code.trim().toUpperCase();
    const cert = await this.prisma.certificate.findFirst({
      where: {
        OR: [{ certificateNo: normalized }, { verificationHash: normalized }],
      },
      include: {
        course: { select: { code: true, title: true, subtitle: true } },
      },
    });

    if (!cert) {
      return {
        valid: false,
        status: 'NOT_FOUND',
        message: 'ไม่พบเอกสารรับรองการเข้าร่วมข่ายที่ตรงกับหมายเลขนี้ในระบบ',
      };
    }

    const isExpired = cert.expiresAt < new Date();
    const effectiveStatus = cert.status === 'REVOKED' ? 'REVOKED' : isExpired ? 'EXPIRED' : 'ACTIVE';

    return {
      valid: effectiveStatus === 'ACTIVE',
      status: effectiveStatus,
      message:
        effectiveStatus === 'ACTIVE'
          ? 'เอกสารรับรองถูกต้องและยังมีผลบังคับใช้'
          : effectiveStatus === 'REVOKED'
            ? `เอกสารรับรองถูกเพิกถอน (${cert.revokedReason || 'ตามคำสั่งเจ้าหน้าที่'})`
            : 'เอกสารรับรองหมดอายุแล้ว',
      certificate: {
        certificateNo: cert.certificateNo,
        verificationHash: cert.verificationHash,
        holderFullName: cert.holderFullName,
        holderCitizenIdMask: cert.holderCitizenIdMask,
        holderOrganization: cert.holderOrganization,
        networkName: cert.networkName,
        courseCode: cert.course.code,
        courseTitle: cert.course.title,
        scorePercent: cert.scorePercent,
        issuedBy: cert.issuedBy,
        issuedAt: cert.issuedAt,
        expiresAt: cert.expiresAt,
        status: effectiveStatus,
      },
    };
  }

  private attachVerifyUrl<T extends { certificateNo: string }>(cert: T) {
    const publicWebUrl = this.configService.get<string>('PUBLIC_WEB_URL', 'http://localhost:5173');
    return {
      ...cert,
      verifyUrl: `${publicWebUrl}/verify?code=${encodeURIComponent(cert.certificateNo)}`,
    };
  }
}
