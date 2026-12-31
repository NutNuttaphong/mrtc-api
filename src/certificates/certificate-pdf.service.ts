import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import type PDFKit from 'pdfkit';
import * as QRCode from 'qrcode';

export interface CertificatePdfInput {
  certificateNo: string;
  verificationHash: string;
  holderFullName: string;
  holderCitizenIdMask: string;
  holderOrganization: string;
  networkName: string;
  courseTitle: string;
  courseCode: string;
  scorePercent: number;
  status: string;
  revokedReason?: string | null;
  issuedBy: string;
  issuedAt: Date;
  expiresAt: Date;
  verifyUrl: string;
}

function formatThaiDate(date: Date): string {
  return date.toLocaleDateString('th-TH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function findFirstExistingFont(candidates: string[]): string | null {
  for (const fontPath of candidates) {
    if (fontPath && fs.existsSync(fontPath)) {
      return fontPath;
    }
  }
  return null;
}

@Injectable()
export class CertificatePdfService {
  private readonly regularFontPath: string | null;
  private readonly boldFontPath: string | null;
  private readonly emblemPath: string | null;

  constructor() {
    this.regularFontPath = findFirstExistingFont([
      process.env.PDF_FONT_REGULAR || '',
      path.join(process.cwd(), 'assets', 'fonts', 'Sarabun-Regular.ttf'),
      'C:\\Windows\\Fonts\\tahoma.ttf',
      'C:\\Windows\\Fonts\\leelawad.ttf',
      '/usr/share/fonts/truetype/tlwg/Garuda.ttf',
      '/usr/share/fonts/truetype/noto/NotoSansThai-Regular.ttf',
    ]);

    this.boldFontPath = findFirstExistingFont([
      process.env.PDF_FONT_BOLD || '',
      path.join(process.cwd(), 'assets', 'fonts', 'Sarabun-Bold.ttf'),
      'C:\\Windows\\Fonts\\tahomabd.ttf',
      'C:\\Windows\\Fonts\\leelawdb.ttf',
      '/usr/share/fonts/truetype/tlwg/Garuda-Bold.ttf',
      '/usr/share/fonts/truetype/noto/NotoSansThai-Bold.ttf',
    ]);

    this.emblemPath = findFirstExistingFont([
      path.join(process.cwd(), 'assets', 'rtp-emblem.png'),
      path.join(__dirname, '..', '..', 'assets', 'rtp-emblem.png'),
    ]);
  }

  async generatePdfBuffer(cert: CertificatePdfInput): Promise<Buffer> {
    const qrBuffer = await QRCode.toBuffer(cert.verifyUrl, {
      type: 'png',
      width: 180,
      margin: 1,
      errorCorrectionLevel: 'M',
    });

    // Lazy-require pdfkit so Jest CJS test runners importing AppModule do not eagerly parse fontkit ESM
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const PDFDocument = require('pdfkit') as typeof PDFKit;

    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: 0,
        info: {
          Title: `MRTC Certificate ${cert.certificateNo}`,
          Author: cert.issuedBy,
          Subject: 'MRTC Synthesizer Online Certificate - Royal Thai Police',
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const fontRegular = this.regularFontPath ? 'ThaiRegular' : 'Helvetica';
      const fontBold = this.boldFontPath ? 'ThaiBold' : 'Helvetica-Bold';

      if (this.regularFontPath) {
        doc.registerFont('ThaiRegular', this.regularFontPath);
      }
      if (this.boldFontPath) {
        doc.registerFont('ThaiBold', this.boldFontPath);
      }

      const pageW = doc.page.width; // 841.89
      const pageH = doc.page.height; // 595.28

      // Crisp off-white certificate background
      doc.rect(0, 0, pageW, pageH).fill('#FDFCFA');

      // Outer Royal Gold Frame & Inner Maroon Frame
      doc.lineWidth(4).strokeColor('#C99A2E').rect(24, 24, pageW - 48, pageH - 48).stroke();
      doc.lineWidth(1.5).strokeColor('#7A1221').rect(34, 34, pageW - 68, pageH - 68).stroke();

      // Top Official Header Band
      doc.rect(35, 35, pageW - 70, 86).fill('#0F2342');
      doc.rect(35, 121, pageW - 70, 4).fill('#C99A2E');

      // Royal Thai Police Official Emblem (PNG if present, vector shield fallback)
      const cx = pageW / 2;

      // Official Royal Thai Police Emblem Watermark (centered in certificate body)
      if (this.emblemPath) {
        doc.save();
        doc.opacity(0.11);
        doc.image(this.emblemPath, cx - 155, 185, { width: 310, height: 310 });
        doc.restore();
      }
      if (this.emblemPath) {
        doc.image(this.emblemPath, cx - 32, 46, { width: 64, height: 64 });
      } else {
        doc
          .save()
          .moveTo(cx, 44)
          .lineTo(cx + 22, 52)
          .lineTo(cx + 22, 72)
          .bezierCurveTo(cx + 22, 86, cx + 12, 95, cx, 102)
          .bezierCurveTo(cx - 12, 95, cx - 22, 86, cx - 22, 72)
          .lineTo(cx - 22, 52)
          .closePath()
          .fillAndStroke('#7A1221', '#E5C36A')
          .restore();
      }

      doc
        .fillColor('#E5C36A')
        .font(fontBold)
        .fontSize(11)
        .text('ROYAL THAI POLICE  •  POLICE COMMUNICATIONS BUREAU', 48, 52, {
          width: 310,
          align: 'left',
        });

      doc
        .fillColor('#FFFFFF')
        .font(fontRegular)
        .fontSize(10)
        .text('กองตำรวจสื่อสาร สำนักงานตำรวจแห่งชาติ', 48, 72, {
          width: 310,
          align: 'left',
        });

      doc
        .fillColor('#E5C36A')
        .font(fontBold)
        .fontSize(10)
        .text(`เลขที่เอกสาร: ${cert.certificateNo}`, pageW - 358, 56, {
          width: 310,
          align: 'right',
        });

      doc
        .fillColor('#CBD5E1')
        .font(fontRegular)
        .fontSize(9)
        .text(`สถานะ: ${cert.status}`, pageW - 358, 74, {
          width: 310,
          align: 'right',
        });

      // Certificate Main Title
      doc
        .fillColor('#7A1221')
        .font(fontBold)
        .fontSize(22)
        .text('เอกสารรับรองการผ่านการอบรมและเข้าร่วมข่ายวิทยุสื่อสาร', 60, 146, {
          width: pageW - 120,
          align: 'center',
        });

      doc
        .fillColor('#0F2342')
        .font(fontBold)
        .fontSize(12)
        .text('MRTC SYNTHESIZER ONLINE CERTIFICATE (ประเภท 2)', 60, 180, {
          width: pageW - 120,
          align: 'center',
        });

      // Holder Section
      doc
        .fillColor('#475569')
        .font(fontRegular)
        .fontSize(12)
        .text('กองตำรวจสื่อสาร สำนักงานตำรวจแห่งชาติ ขอรับรองว่า', 60, 212, {
          width: pageW - 120,
          align: 'center',
        });

      doc
        .fillColor('#0F2342')
        .font(fontBold)
        .fontSize(26)
        .text(cert.holderFullName, 60, 236, {
          width: pageW - 120,
          align: 'center',
        });

      doc
        .fillColor('#334155')
        .font(fontRegular)
        .fontSize(11)
        .text(
          `เลขประจำตัวประชาชน: ${cert.holderCitizenIdMask}    |    สังกัด/หน่วยงาน: ${cert.holderOrganization}`,
          60,
          278,
          { width: pageW - 120, align: 'center' },
        );

      // Course Highlight Box (translucent so emblem watermark softly shows through)
      doc.save();
      doc.fillOpacity(0.75);
      doc
        .roundedRect(110, 306, pageW - 220, 56, 8)
        .fillAndStroke('#FEF2F2', '#FECACA');
      doc.restore();

      doc
        .fillColor('#475569')
        .font(fontRegular)
        .fontSize(10)
        .text(`ได้ผ่านการอบรมและทดสอบมาตรฐานความรู้ (${cert.courseCode}) หลักสูตร`, 125, 314, {
          width: pageW - 250,
          align: 'center',
        });

      doc
        .fillColor('#7A1221')
        .font(fontBold)
        .fontSize(13)
        .text(cert.courseTitle, 125, 332, {
          width: pageW - 250,
          align: 'center',
        });

      // 3 Metadata Cards
      const cardY = 378;
      const cardW = 195;
      const cardGap = 18;
      const startX = (pageW - (cardW * 3 + cardGap * 2)) / 2;

      const cards = [
        { label: 'คะแนนสอบวัดผล', value: `${cert.scorePercent}% (ผ่านเกณฑ์)`, color: '#047857' },
        { label: 'วันที่ออกเอกสารรับรอง', value: formatThaiDate(cert.issuedAt), color: '#0F2342' },
        { label: 'วันหมดอายุ', value: formatThaiDate(cert.expiresAt), color: '#0F2342' },
      ];

      cards.forEach((c, idx) => {
        const x = startX + idx * (cardW + cardGap);
        doc.save();
        doc.fillOpacity(0.8);
        doc.roundedRect(x, cardY, cardW, 48, 6).fillAndStroke('#F8FAFC', '#E2E8F0');
        doc.restore();
        doc
          .fillColor('#64748B')
          .font(fontRegular)
          .fontSize(9)
          .text(c.label, x + 8, cardY + 8, { width: cardW - 16, align: 'center' });
        doc
          .fillColor(c.color)
          .font(fontBold)
          .fontSize(11)
          .text(c.value, x + 8, cardY + 24, { width: cardW - 16, align: 'center' });
      });

      // Bottom Signature + QR Code Verification Block
      const footerY = 446;
      doc.moveTo(60, footerY - 8).lineTo(pageW - 60, footerY - 8).lineWidth(0.75).strokeColor('#CBD5E1').stroke();

      // QR Code on Bottom Left
      doc.rect(62, footerY + 2, 86, 86).fillAndStroke('#FFFFFF', '#CBD5E1');
      doc.image(qrBuffer, 66, footerY + 6, { width: 78, height: 78 });

      doc
        .fillColor('#0F2342')
        .font(fontBold)
        .fontSize(10)
        .text('สแกน QR Code เพื่อตรวจสอบสถานะใบรับรอง', 162, footerY + 12);
      doc
        .fillColor('#475569')
        .font(fontRegular)
        .fontSize(9)
        .text(`URL: ${cert.verifyUrl}`, 162, footerY + 30, { width: 320 });
      doc
        .fillColor('#64748B')
        .font(fontRegular)
        .fontSize(9)
        .text(`VERIFICATION HASH: ${cert.verificationHash}`, 162, footerY + 48);
      doc
        .fillColor('#64748B')
        .font(fontRegular)
        .fontSize(8.5)
        .text(`ข่ายสื่อสาร: ${cert.networkName}`, 162, footerY + 66, { width: 340 });

      // Digital Signature on Bottom Right
      doc
        .fillColor('#64748B')
        .font(fontRegular)
        .fontSize(9)
        .text('ลงนามรับรองด้วยระบบอิเล็กทรอนิกส์ (MRTC Digital Sign)', pageW - 330, footerY + 16, {
          width: 270,
          align: 'center',
        });
      doc
        .moveTo(pageW - 280, footerY + 48)
        .lineTo(pageW - 110, footerY + 48)
        .strokeColor('#94A3B8')
        .stroke();
      doc
        .fillColor('#0F2342')
        .font(fontBold)
        .fontSize(11)
        .text('ผู้บังคับการกองตำรวจสื่อสาร', pageW - 330, footerY + 54, {
          width: 270,
          align: 'center',
        });
      doc
        .fillColor('#475569')
        .font(fontRegular)
        .fontSize(9.5)
        .text(cert.issuedBy, pageW - 330, footerY + 72, {
          width: 270,
          align: 'center',
        });

      // REVOKED Stamp Watermark if certificate is revoked
      if (cert.status === 'REVOKED') {
        doc.save();
        doc.rotate(-18, { origin: [pageW / 2, pageH / 2] });
        doc
          .lineWidth(4)
          .strokeColor('#DC2626')
          .roundedRect(pageW / 2 - 190, pageH / 2 - 42, 380, 84, 10)
          .fillAndStroke('#FFFFFF', '#DC2626');
        doc
          .fillColor('#DC2626')
          .font(fontBold)
          .fontSize(26)
          .text('REVOKED / เพิกถอนแล้ว', pageW / 2 - 180, pageH / 2 - 22, {
            width: 360,
            align: 'center',
          });
        doc.restore();
      }

      doc.end();
    });
  }
}
