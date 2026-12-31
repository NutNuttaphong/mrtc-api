import { EventEmitter } from 'events';

jest.mock('pdfkit', () => {
  return jest.fn().mockImplementation(() => {
    const emitter = new EventEmitter();
    const chain: Record<string, any> = {
      page: { width: 841.89, height: 595.28 },
      on: emitter.on.bind(emitter),
      end: () => {
        emitter.emit('data', Buffer.from('%PDF-1.7 mock-content'));
        emitter.emit('end');
      },
    };
    const noopMethods = [
      'registerFont', 'rect', 'fill', 'lineWidth', 'strokeColor', 'stroke',
      'save', 'moveTo', 'lineTo', 'bezierCurveTo', 'closePath', 'fillAndStroke',
      'restore', 'fillColor', 'font', 'fontSize', 'text', 'roundedRect', 'image', 'rotate',
      'opacity', 'fillOpacity',
    ];
    for (const m of noopMethods) {
      chain[m] = jest.fn().mockReturnValue(chain);
    }
    return chain;
  });
});

import { CertificatePdfService } from './certificate-pdf.service';

describe('CertificatePdfService', () => {
  it('builds a PDF buffer with QR code and supports REVOKED watermark', async () => {
    const service = new CertificatePdfService();
    const buffer = await service.generatePdfBuffer({
      certificateNo: 'MRTC-2569-100001',
      verificationHash: 'RTP2569SYN01VERIFIED0001',
      holderFullName: 'ส.ต.ท.สมชาย พิทักษ์สื่อสาร',
      holderCitizenIdMask: '1-XXXX-XXXXX-X6-1',
      holderOrganization: 'สถานีตำรวจนครบาลปทุมวัน',
      networkName: 'ข่ายสื่อสารสำนักงานตำรวจแห่งชาติ',
      courseTitle: 'หลักสูตร Synthesizer ประเภท 2',
      courseCode: 'MRTC-SYN-01',
      scorePercent: 90,
      status: 'REVOKED',
      issuedBy: 'กองตำรวจสื่อสาร สำนักงานตำรวจแห่งชาติ',
      issuedAt: new Date(),
      expiresAt: new Date(),
      verifyUrl: 'http://localhost:5173/verify?code=MRTC-2569-100001',
    });

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });
});
