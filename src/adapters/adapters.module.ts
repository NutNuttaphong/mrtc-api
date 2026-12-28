import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OTP_PROVIDER_TOKEN } from './otp/otp.interface';
import { MockOtpProvider } from './otp/mock-otp.provider';
import { GatewayOtpProvider } from './otp/webhook-otp.provider';
import { THAID_PROVIDER_TOKEN } from './thaid/thaid.interface';
import { MockThaiDProvider } from './thaid/mock-thaid.provider';
import { OidcThaiDProvider } from './thaid/oidc-thaid.provider';
import {
  LocalMediaStorageProvider,
  MEDIA_STORAGE_TOKEN,
  S3MediaStorageProvider,
} from './storage/media-storage.provider';

@Global()
@Module({
  providers: [
    MockOtpProvider,
    GatewayOtpProvider,
    MockThaiDProvider,
    OidcThaiDProvider,
    LocalMediaStorageProvider,
    S3MediaStorageProvider,
    {
      provide: OTP_PROVIDER_TOKEN,
      inject: [ConfigService, MockOtpProvider, GatewayOtpProvider],
      useFactory: (
        config: ConfigService,
        mock: MockOtpProvider,
        gateway: GatewayOtpProvider,
      ) => (config.get<string>('OTP_MODE') === 'gateway' ? gateway : mock),
    },
    {
      provide: THAID_PROVIDER_TOKEN,
      inject: [ConfigService, MockThaiDProvider, OidcThaiDProvider],
      useFactory: (
        config: ConfigService,
        mock: MockThaiDProvider,
        oidc: OidcThaiDProvider,
      ) => (config.get<string>('THAID_MODE') === 'oidc' ? oidc : mock),
    },
    {
      provide: MEDIA_STORAGE_TOKEN,
      inject: [ConfigService, LocalMediaStorageProvider, S3MediaStorageProvider],
      useFactory: (
        config: ConfigService,
        local: LocalMediaStorageProvider,
        s3: S3MediaStorageProvider,
      ) => (config.get<string>('STORAGE_MODE') === 's3' ? s3 : local),
    },
  ],
  exports: [OTP_PROVIDER_TOKEN, THAID_PROVIDER_TOKEN, MEDIA_STORAGE_TOKEN],
})
export class AdaptersModule {}
