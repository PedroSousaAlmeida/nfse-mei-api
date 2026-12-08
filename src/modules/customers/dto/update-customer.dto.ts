import { Transform } from 'class-transformer'
import { ApiPropertyOptional } from '@nestjs/swagger'
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator'
import { IsCpfOrCnpj, toDocument } from '../../../common/validators/document'

/**
 * Campo ausente = não muda. `null` limpa `email`/`telefone`. Em `documento` e
 * `nome` (obrigatórios), `null` é validado e recusado com 400: o `@IsOptional()`
 * deixaria passar e o banco responderia 500.
 */
const presente = (field: keyof UpdateCustomerDto) => (o: UpdateCustomerDto) =>
  o[field] !== undefined

export class UpdateCustomerDto {
  @ApiPropertyOptional({ example: '11444777000161' })
  @ValidateIf(presente('documento'))
  @Transform(toDocument)
  @IsCpfOrCnpj()
  documento?: string

  @ApiPropertyOptional({ example: 'Empresa Cliente Ltda' })
  @ValidateIf(presente('nome'))
  @IsString()
  @Length(2, 150)
  nome?: string

  @ApiPropertyOptional({
    example: 'fin@cliente.com',
    nullable: true,
    description: '`null` limpa o campo',
    type: String,
  })
  @IsOptional()
  @IsEmail()
  email?: string | null

  @ApiPropertyOptional({
    example: '11999999999',
    nullable: true,
    description: '10 ou 11 dígitos. `null` limpa o campo',
    type: String,
  })
  @IsOptional()
  @Matches(/^\d{10,11}$/, { message: 'telefone must be 10 or 11 digits' })
  telefone?: string | null
}
