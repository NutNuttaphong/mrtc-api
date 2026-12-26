import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PortalService } from './portal.service';

@ApiTags('Portal')
@Controller('portal')
export class PortalController {
  constructor(private readonly portalService: PortalService) {}

  @Get('health')
  @ApiOperation({ summary: 'ตรวจสอบสถานะการทำงานของ API และฐานข้อมูล (Healthcheck)' })
  getHealth() {
    return this.portalService.getHealth();
  }

  @Get('stats')
  @ApiOperation({ summary: 'ดูสถิติภาพรวมระบบ MRTC สาธารณะ' })
  getPublicStats() {
    return this.portalService.getPublicStats();
  }

  @Get('announcements')
  @ApiOperation({ summary: 'ดูข่าวสารและประกาศจากกองตำรวจสื่อสาร' })
  @ApiQuery({ name: 'category', required: false })
  getAnnouncements(@Query('category') category?: string) {
    return this.portalService.getAnnouncements(category);
  }

  @Get('knowledge')
  @ApiOperation({ summary: 'ดูบทความคลังความรู้และคู่มือการใช้งาน' })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'search', required: false })
  getKnowledgeArticles(@Query('category') category?: string, @Query('search') search?: string) {
    return this.portalService.getKnowledgeArticles(category, search);
  }

  @Get('knowledge/:slug')
  @ApiOperation({ summary: 'อ่านบทความคลังความรู้ตาม slug' })
  getKnowledgeArticleBySlug(@Param('slug') slug: string) {
    return this.portalService.getKnowledgeArticleBySlug(slug);
  }
}
