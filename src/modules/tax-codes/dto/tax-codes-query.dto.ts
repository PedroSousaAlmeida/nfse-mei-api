import { ApiPropertyOptional } from '@nestjs/swagger'
import { Transform } from 'class-transformer'
import { IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator'

export class TaxCodesSearchQueryDto {
  @ApiPropertyOptional({
    example: 'desenvolvimento de sistemas',
    description:
      'Palavras da descrição (sem ligar para acento) ou o começo do código, com ou sem pontos. Vazio lista do começo.',
  })
  @IsOptional()
  @IsString()
  @Length(0, 100)
  search?: string

  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^\d{1,3}$/.test(value.trim()) ?
      Number(value.trim())
    : value
  )
  @IsInt({ message: 'limit must be an integer' })
  @Min(1)
  @Max(50)
  limit?: number
}
