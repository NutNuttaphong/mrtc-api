import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { RadioService } from './radio.service';
import { CreateRadioEquipmentDto } from './radio.dto';

@ApiTags('Radio Equipment (NBTC)')
@Controller('radio')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class RadioController {
  constructor(private readonly radioService: RadioService) {}

  @Get('me')
  @ApiOperation({ summary: 'ดูรายการเครื่องวิทยุสื่อสาร (กสทช.) ที่ผู้ใช้งานลงทะเบียนไว้' })
  getMyEquipments(@CurrentUser() user: AuthUser) {
    return this.radioService.getMyEquipments(user.userId);
  }

  @Post()
  @ApiOperation({ summary: 'ลงทะเบียนเครื่องวิทยุคมนาคมสังเคราะห์ความถี่ (กสทช.) เพื่อรอเจ้าหน้าที่ตรวจสอบ' })
  registerEquipment(@CurrentUser() user: AuthUser, @Body() dto: CreateRadioEquipmentDto) {
    return this.radioService.registerEquipment(user.userId, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'ยกเลิกคำขอลงทะเบียนเครื่องวิทยุสื่อสารที่ยังรอตรวจสอบ' })
  deleteMyPendingEquipment(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.radioService.deleteMyPendingEquipment(id, user.userId);
  }
}
