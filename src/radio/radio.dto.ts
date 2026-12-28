import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateRadioEquipmentDto {
  @ApiProperty({ example: 'ICOM' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณาระบุยี่ห้อเครื่องวิทยุสื่อสาร' })
  @MaxLength(80)
  brand!: string;

  @ApiProperty({ example: 'IC-V86-T' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณาระบุรุ่นเครื่องวิทยุสื่อสาร' })
  @MaxLength(80)
  model!: string;

  @ApiProperty({ example: 'SN-2026-88412' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณาระบุหมายเลขเครื่อง (Serial Number)' })
  @MaxLength(80)
  serialNumber!: string;

  @ApiProperty({ example: 'กสทช. 01234-68-0001' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณาระบุหมายเลขทะเบียน กสทช. / ปท.' })
  @MaxLength(80)
  nbtcNumber!: string;

  @ApiPropertyOptional({ example: 'VHF 136-174 MHz (Synthesizer Type 2)' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  frequencyBand?: string;

  @ApiProperty({ example: 'ข่ายสื่อสาร สน.ปทุมวัน / กองตำรวจสื่อสาร' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'กรุณาระบุข่ายสื่อสารที่ขอเข้าร่วม' })
  @MaxLength(150)
  networkName!: string;
}
