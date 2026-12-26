import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { IThaiDProvider, ThaiDProfile } from './thaid.interface';
import { generateValidThaiCitizenId } from '../../common/utils/citizen-id.util';

const SANDBOX_PROFILES: Record<string, ThaiDProfile> = {
  'THAID-DEMO-001': {
    subjectId: 'dopa-thaid-demo-001',
    citizenId: '1100501234567',
    prefix: 'ส.ต.ท.',
    firstName: 'สมชาย',
    lastName: 'พิทักษ์สื่อสาร',
    phone: '0812345678',
  },
  'THAID-DEMO-002': {
    subjectId: 'dopa-thaid-demo-002',
    citizenId: '1100809876547',
    prefix: 'นางสาว',
    firstName: 'พิมพ์ชนก',
    lastName: 'อาสาสมัคร',
    phone: '0898765432',
  },
};

@Injectable()
export class MockThaiDProvider implements IThaiDProvider {
  private readonly logger = new Logger(MockThaiDProvider.name);

  async verifyAuthorizationCode(authCode: string): Promise<ThaiDProfile> {
    this.logger.log(`[SANDBOX ThaiD] Verifying authorization code: ${authCode}`);

    const preset = SANDBOX_PROFILES[authCode];
    if (preset) {
      return preset;
    }

    if (authCode.startsWith('THAID-CUSTOM-')) {
      const base12 = authCode.replace('THAID-CUSTOM-', '').replace(/\D/g, '').padStart(12, '110050').slice(-12);
      const validCitizenId = generateValidThaiCitizenId(base12);
      return {
        subjectId: `dopa-thaid-${validCitizenId}`,
        citizenId: validCitizenId,
        prefix: 'นาย',
        firstName: 'ผู้ยืนยันตัวตน',
        lastName: 'ไทยดี',
        phone: `08${validCitizenId.slice(0, 8)}`,
      };
    }

    throw new BadRequestException('รหัสยืนยันตัวตน ThaiD Sandbox ไม่ถูกต้อง');
  }
}
