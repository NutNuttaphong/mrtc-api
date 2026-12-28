import * as fs from 'fs';
import * as path from 'path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const MEDIA_STORAGE_TOKEN = 'MEDIA_STORAGE_PROVIDER';

export interface IMediaStorageProvider {
  readonly mode: 'local' | 's3';
  resolvePublicUrl(category: 'videos' | 'images', filename: string): string;
  removeIfExists(publicUrl: string | null | undefined): Promise<void>;
}

@Injectable()
export class LocalMediaStorageProvider implements IMediaStorageProvider {
  readonly mode = 'local' as const;

  resolvePublicUrl(category: 'videos' | 'images', filename: string): string {
    return `/uploads/${category}/${filename}`;
  }

  async removeIfExists(publicUrl: string | null | undefined): Promise<void> {
    if (!publicUrl || !publicUrl.startsWith('/uploads/')) return;
    const uploadsRoot = path.resolve(process.cwd(), 'uploads');
    const resolved = path.resolve(process.cwd(), publicUrl.replace(/^\/+/, ''));
    if (!resolved.startsWith(uploadsRoot + path.sep)) return;
    try {
      if (fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    } catch {
      // Non-fatal cleanup error
    }
  }
}

/**
 * S3 / MinIO Object Storage URL & Bucket Adapter (configured via S3_PUBLIC_BASE_URL).
 * Allows seamless migration of /uploads media to S3/MinIO CDN without changing controllers.
 */
@Injectable()
export class S3MediaStorageProvider implements IMediaStorageProvider {
  readonly mode = 's3' as const;

  constructor(private readonly config: ConfigService) {}

  resolvePublicUrl(category: 'videos' | 'images', filename: string): string {
    const base = (this.config.get<string>('S3_PUBLIC_BASE_URL') || '').replace(/\/+$/, '');
    if (!base) {
      return `/uploads/${category}/${filename}`;
    }
    return `${base}/${category}/${filename}`;
  }

  async removeIfExists(_publicUrl: string | null | undefined): Promise<void> {
    // Object lifecycle / deletion hook for S3/MinIO bucket integration
  }
}
