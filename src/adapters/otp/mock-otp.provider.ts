import { Injectable, Logger } from '@nestjs/common';
import { IOtpProvider, OtpDispatchPayload, OtpDispatchResult } from './otp.interface';

@Injectable()
export class MockOtpProvider implements IOtpProvider {
  private readonly logger = new Logger(MockOtpProvider.name);

  async sendOtp(payload: OtpDispatchPayload): Promise<OtpDispatchResult> {
    const isProduction = process.env.NODE_ENV === 'production';
    this.logger.log(
      `[SANDBOX OTP] purpose=${payload.purpose} target=${payload.target} ref=${payload.refCode} code=${isProduction ? '******' : payload.code}`,
    );

    return {
      provider: 'mock-sandbox',
      delivered: true,
      refCode: payload.refCode,
      ...(isProduction ? {} : { devCode: payload.code }),
    };
  }
}
