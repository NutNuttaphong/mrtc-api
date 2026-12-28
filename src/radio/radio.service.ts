import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRadioEquipmentDto } from './radio.dto';

@Injectable()
export class RadioService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyEquipments(userId: string) {
    return this.prisma.radioEquipment.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async registerEquipment(userId: string, dto: CreateRadioEquipmentDto) {
    const created = await this.prisma.radioEquipment.create({
      data: {
        userId,
        brand: dto.brand,
        model: dto.model,
        serialNumber: dto.serialNumber,
        nbtcNumber: dto.nbtcNumber,
        frequencyBand: dto.frequencyBand || 'VHF 136-174 MHz (Synthesizer Type 2)',
        networkName: dto.networkName,
        status: 'PENDING',
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId,
        action: 'RADIO_EQUIPMENT_REGISTERED',
        entityType: 'RADIO_EQUIPMENT',
        entityId: created.id,
        detail: `${created.brand} ${created.model} (NBTC: ${created.nbtcNumber})`,
      },
    });

    return created;
  }

  async deleteMyPendingEquipment(id: string, userId: string) {
    const existing = await this.prisma.radioEquipment.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('ไม่พบคำขอลงทะเบียนเครื่องวิทยุสื่อสาร');
    }
    if (existing.userId !== userId) {
      throw new ForbiddenException('ไม่มีสิทธิ์ลบข้อมูลของผู้ใช้อื่น');
    }
    if (existing.status !== 'PENDING') {
      throw new BadRequestException('ไม่สามารถลบคำขอที่เจ้าหน้าที่พิจารณาแล้วได้');
    }

    await this.prisma.radioEquipment.delete({ where: { id } });
    return { deleted: true, id };
  }
}
