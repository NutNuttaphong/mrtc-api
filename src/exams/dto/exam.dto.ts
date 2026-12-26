import { ApiProperty } from '@nestjs/swagger';
import { IsObject } from 'class-validator';

export class SubmitExamDto {
  @ApiProperty({
    description: 'Map of questionId to selected option index (0-3)',
    example: { q1: 0, q2: 2 },
  })
  @IsObject()
  answers!: Record<string, number>;
}

export class SaveExamDraftDto {
  @ApiProperty({
    description: 'Draft answers map auto-saved during an active exam attempt',
    example: { q1: 1 },
  })
  @IsObject()
  answers!: Record<string, number>;
}
