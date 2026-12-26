import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

export class UpdateLessonProgressDto {
  @ApiProperty({ example: 15, description: 'จำนวนวินาทีที่ผู้เรียนรับชมวิดีโอจริง' })
  @IsInt()
  @Min(0)
  watchedSeconds!: number;
}
