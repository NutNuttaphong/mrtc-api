import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IOtpProvider, OtpDispatchPayload, OtpDispatchResult } from './otp.interface';

/**
 * Production HTTP SMS/Email OTP Gateway Adapter.
 * Activated when OTP_MODE=gateway with OTP_GATEWAY_URL and OTP_GATEWAY_API_KEY.
 */
@Injectable()
export class GatewayOtpProvider implements IOtpProvider {
  constructor(private readonly config: ConfigService) {}

  async sendOtp(payload: OtpDispatchPayload): Promise<OtpDispatchResult> {
    const gatewayUrl = this.config.get<string>('OTP_GATEWAY_URL');
    const apiKey = this.config.get<string>('OTP_GATEWAY_API_KEY');
    const sender = this.config.get<string>('OTP_SENDER_NAME', 'MRTC-RTP');

    if (!gatewayUrl || !apiKey) {
      throw new ServiceUnavailableException(
        'ระบบส่ง OTP Gateway ยังไม่ได้ตั้งค่า OTP_GATEWAY_URL และ OTP_GATEWAY_API_KEY',
      );
    }

    const channel = payload.target.includes('@') ? 'EMAIL' : 'SMS';
    const message =
      payload.purpose === 'RESET_PASSWORD'
        ? `[MRTC ตร.] รหัส OTP กู้คืนรหัสผ่านของคุณคือ ${payload.code} (Ref: ${payload.refCode}) หมดอายุใน 5 นาที`
        : `[MRTC ตร.] รหัส OTP สมัครสมาชิกของคุณคือ ${payload.code} (Ref: ${payload.refCode}) หมดอายุใน 5 นาที`;

    const res = await fetch(gatewayUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        sender,
        channel,
        to: payload.target,
        refCode: payload.refCode,
        message,
      }),
    });

    if (!res.ok) {
      throw new ServiceUnavailableException(
        `ไม่สามารถส่งรหัส OTP ผ่านเกตเวย์ได้ในขณะนี้ (HTTP ${res.status})`,
      );
    }

    return {
      provider: `MRTC_HTTP_${channel}_GATEWAY`,
      delivered: true,
      refCode: payload.refCode,
    };
  }
}
