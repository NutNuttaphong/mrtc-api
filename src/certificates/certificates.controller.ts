import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { CertificatesService } from './certificates.service';
import { CertificatePdfService } from './certificate-pdf.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';

@ApiTags('Certificates')
@Controller('certificates')
export class CertificatesController {
  constructor(
    private readonly certificatesService: CertificatesService,
    private readonly certificatePdfService: CertificatePdfService,
  ) {}

  @Get('verify')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'ตรวจสอบเอกสารรับรองการเข้าร่วมข่ายสาธารณะ (รองรับเลขที่ใบรับรองหรือรหัส Hash)' })
  @ApiQuery({ name: 'code', required: true, example: 'MRTC-2569-100001' })
  verifyPublic(@Query('code') code: string) {
    return this.certificatesService.verifyPublic(code || '');
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ดูรายการใบรับรองของฉัน' })
  getMyCertificates(@CurrentUser() user: AuthUser) {
    return this.certificatesService.getMyCertificates(user.userId);
  }

  @Get(':id/pdf')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ดาวน์โหลดไฟล์ PDF เอกสารรับรองทางการ (A4 Landscape พร้อม QR Code)' })
  async downloadCertificatePdf(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    const cert = await this.certificatesService.getCertificateById(id, user.userId, user.role);
    const pdfBuffer = await this.certificatePdfService.generatePdfBuffer({
      certificateNo: cert.certificateNo,
      verificationHash: cert.verificationHash,
      holderFullName: cert.holderFullName,
      holderCitizenIdMask: cert.holderCitizenIdMask,
      holderOrganization: cert.holderOrganization,
      networkName: cert.networkName,
      courseTitle: cert.course.title,
      courseCode: cert.course.code,
      scorePercent: cert.scorePercent,
      status: cert.status,
      revokedReason: cert.revokedReason,
      issuedBy: cert.issuedBy,
      issuedAt: cert.issuedAt,
      expiresAt: cert.expiresAt,
      verifyUrl: cert.verifyUrl,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${cert.certificateNo}.pdf"`,
    );
    res.setHeader('Content-Length', pdfBuffer.length.toString());
    res.send(pdfBuffer);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ดูรายละเอียดใบรับรองสำหรับพิมพ์/ดาวน์โหลด' })
  getCertificateById(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.certificatesService.getCertificateById(id, user.userId, user.role);
  }
}
