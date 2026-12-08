import { ApiPropertyOptional } from '@nestjs/swagger'
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator'

/**
 * Campo ausente = não muda. Nos campos opcionais da empresa, `null` limpa o valor.
 * Nos obrigatórios (`razaoSocial`, `codigoMunicipio`), `null` é validado e
 * recusado com 400: o `@IsOptional()` deixaria passar e o banco responderia 500.
 */
const presente = (field: keyof UpdateCompanyDto) => (o: UpdateCompanyDto) =>
  o[field] !== undefined

export class UpdateCompanyDto {
  @ApiPropertyOptional({
    example: 'Minha MEI LTDA',
    minLength: 2,
    maxLength: 150,
  })
  @ValidateIf(presente('razaoSocial'))
  @IsString()
  @Length(2, 150)
  razaoSocial?: string

  @ApiPropertyOptional({
    example: '123456',
    maxLength: 20,
    nullable: true,
    description: '`null` limpa o campo',
    type: String,
  })
  @IsOptional()
  @IsString()
  @Length(1, 20)
  inscricaoMunicipal?: string | null

  @ApiPropertyOptional({
    example: '3550308',
    description: 'Código IBGE do município (7 dígitos)',
  })
  @ValidateIf(presente('codigoMunicipio'))
  @Matches(/^\d{7}$/, {
    message: 'codigoMunicipio must be the 7-digit IBGE code',
  })
  codigoMunicipio?: string

  @ApiPropertyOptional({
    example: 'contato@exemplo.com',
    nullable: true,
    description: '`null` limpa o campo',
    type: String,
  })
  @IsOptional()
  @IsEmail()
  email?: string | null

  @ApiPropertyOptional({
    example: '11999999999',
    description: '10 ou 11 dígitos. `null` limpa o campo',
    nullable: true,
    type: String,
  })
  @IsOptional()
  @Matches(/^\d{10,11}$/, { message: 'telefone must be 10 or 11 digits' })
  telefone?: string | null
}
