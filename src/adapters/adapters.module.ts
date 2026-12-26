import { Global, Module } from '@nestjs/common';
import { OTP_PROVIDER_TOKEN } from './otp/otp.interface';
import { MockOtpProvider } from './otp/mock-otp.provider';
import { THAID_PROVIDER_TOKEN } from './thaid/thaid.interface';
import { MockThaiDProvider } from './thaid/mock-thaid.provider';

@Global()
@Module({
  providers: [
    {
      provide: OTP_PROVIDER_TOKEN,
      useClass: MockOtpProvider,
    },
    {
      provide: THAID_PROVIDER_TOKEN,
      useClass: MockThaiDProvider,
    },
  ],
  exports: [OTP_PROVIDER_TOKEN, THAID_PROVIDER_TOKEN],
})
export class AdaptersModule {}
