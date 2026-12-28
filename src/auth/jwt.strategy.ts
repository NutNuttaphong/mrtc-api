import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { AUTH_COOKIE_NAME, extractCookie } from '../common/utils/cookie.util';

export interface JwtPayload {
  sub: string;
  username: string;
  role: string;
  tv?: number;
}

export function resolveJwtSecret(configService: ConfigService): string {
  const secret = configService.get<string>('JWT_SECRET');
  if (secret && secret.trim().length >= 16) {
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('CRITICAL: JWT_SECRET (>= 16 chars) must be set in production environment');
  }
  return 'mrtc-rtp-dev-secret-local-only';
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        (req: Request) => extractCookie(req?.headers?.cookie, AUTH_COOKIE_NAME),
      ]),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(configService),
    });
  }

  async validate(payload: JwtPayload) {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, username: true, role: true, tokenVersion: true, isSuspended: true },
    });

    if (!user || user.isSuspended) {
      throw new UnauthorizedException('ไม่พบบัญชีผู้ใช้งานหรือบัญชีถูกระงับการใช้งานแล้ว');
    }

    const tokenVersion = payload.tv ?? 0;
    if (user.tokenVersion !== tokenVersion) {
      throw new UnauthorizedException('เซสชันหมดอายุหรือถูกออกจากระบบแล้ว กรุณาเข้าสู่ระบบใหม่');
    }

    return {
      userId: user.id,
      username: user.username,
      role: user.role,
    };
  }
}
