export const OTP_PROVIDER_TOKEN = 'OTP_PROVIDER';

export interface OtpDispatchPayload {
  target: string;
  code: string;
  refCode: string;
  purpose: 'REGISTER' | 'RESET_PASSWORD';
}

export interface OtpDispatchResult {
  provider: string;
  delivered: boolean;
  refCode: string;
  devCode?: string;
}

export interface IOtpProvider {
  sendOtp(payload: OtpDispatchPayload): Promise<OtpDispatchResult>;
}
