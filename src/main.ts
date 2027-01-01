import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as express from 'express';
import * as fs from 'fs';
import * as path from 'path';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Trust first proxy (Nginx / Docker / Load Balancer) so rate limiting & AuditLog use real client IP
  app.set('trust proxy', 1);

  // Allow cross-origin video/media loading for uploaded lesson videos
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  // Ensure uploads directory exists and serve statically at /uploads
  const uploadsDir = path.join(process.cwd(), 'uploads');
  fs.mkdirSync(path.join(uploadsDir, 'videos'), { recursive: true });
  fs.mkdirSync(path.join(uploadsDir, 'images'), { recursive: true });
  fs.mkdirSync(path.join(uploadsDir, 'avatars'), { recursive: true });
  app.use('/uploads', express.static(uploadsDir));

  app.setGlobalPrefix('api/v1');

  const corsOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim());

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swaggerEnabled =
    process.env.NODE_ENV !== 'production' || process.env.ENABLE_SWAGGER === 'true';

  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('MRTC Synthesizer Online Certificate API (RTP)')
      .setDescription(
        'REST API ระบบอบรมและรับรองการใช้เครื่องวิทยุสื่อสารแบบสังเคราะห์ความถี่ — กองตำรวจสื่อสาร สำนักงานตำรวจแห่งชาติ',
      )
      .setVersion('1.1.0')
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = Number(process.env.PORT) || 3001;
  await app.listen(port, '0.0.0.0');
  console.log(
    `MRTC API listening on http://0.0.0.0:${port}/api/v1${swaggerEnabled ? ' (Swagger: /api/docs)' : ''}`,
  );
}

bootstrap();
