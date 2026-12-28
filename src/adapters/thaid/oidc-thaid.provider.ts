import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IThaiDProvider, ThaiDProfile } from './thaid.interface';

/**
 * Production DOPA ThaiD OIDC Adapter (Authorization Code Exchange + UserInfo).
 * Activated when THAID_MODE=oidc in environment variables.
 */
@Injectable()
export class OidcThaiDProvider implements IThaiDProvider {
  constructor(private readonly config: ConfigService) {}

  async verifyAuthorizationCode(authCode: string): Promise<ThaiDProfile> {
    const tokenUrl = this.config.get<string>('THAID_TOKEN_URL');
    const userInfoUrl = this.config.get<string>('THAID_USERINFO_URL');
    const clientId = this.config.get<string>('THAID_CLIENT_ID');
    const clientSecret = this.config.get<string>('THAID_CLIENT_SECRET');
    const redirectUri = this.config.get<string>('THAID_REDIRECT_URI');

    if (!tokenUrl || !userInfoUrl || !clientId || !clientSecret || !redirectUri) {
      throw new ServiceUnavailableException(
        'ระบบ ThaiD OIDC ยังไม่ได้ตั้งค่า Environment Variables ให้ครบถ้วน (THAID_TOKEN_URL, THAID_USERINFO_URL, THAID_CLIENT_ID, THAID_CLIENT_SECRET, THAID_REDIRECT_URI)',
      );
    }

    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const tokenRes = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: authCode.trim(),
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenRes.ok) {
      throw new BadRequestException('รหัสยืนยันตัวตน ThaiD ไม่ถูกต้องหรือหมดอายุแล้ว');
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      throw new ServiceUnavailableException('ไม่สามารถรับ Access Token จากระบบ ThaiD ได้');
    }

    const userRes = await fetch(userInfoUrl, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    if (!userRes.ok) {
      throw new ServiceUnavailableException('ไม่สามารถดึงข้อมูลส่วนบุคคลจาก ThaiD UserInfo ได้');
    }

    const info = (await userRes.json()) as {
      sub?: string;
      pid?: string;
      title?: string;
      given_name?: string;
      family_name?: string;
      phone_number?: string;
    };

    if (!info.sub || !info.pid) {
      throw new BadRequestException('ข้อมูลยืนยันตัวตนจาก ThaiD ไม่ครบถ้วน (ไม่พบ pid/sub)');
    }

    return {
      subjectId: info.sub,
      citizenId: info.pid,
      prefix: info.title || 'นาย',
      firstName: info.given_name || '',
      lastName: info.family_name || '',
      phone: info.phone_number,
    };
  }
}
