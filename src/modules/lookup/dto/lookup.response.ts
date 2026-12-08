import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'

export class RegimeModel {
  @ApiProperty() optante: boolean
  @ApiProperty({ type: String, nullable: true, example: '2021-03-10' })
  dataOpcao: string | null
  @ApiProperty({ type: String, nullable: true, example: null })
  dataExclusao: string | null
}

export class EnderecoModel {
  @ApiProperty({ type: String, nullable: true, example: '01310100' })
  cep: string | null
  @ApiProperty({ type: String, nullable: true, example: 'AVENIDA PAULISTA' })
  logradouro: string | null
  @ApiProperty({ type: String, nullable: true, example: '1000' })
  numero: string | null
  @ApiProperty({ type: String, nullable: true, example: 'SALA 1' })
  complemento: string | null
  @ApiProperty({ type: String, nullable: true, example: 'BELA VISTA' })
  bairro: string | null
}

export class CnaeModel {
  @ApiProperty({ example: '6201501' }) codigo: string
  @ApiProperty({ type: String, nullable: true }) descricao: string | null
}

export class LookupAlertModel {
  @ApiProperty({
    enum: [
      'CNPJ_INACTIVE',
      'CNPJ_EXCLUDED_FROM_MEI',
      'CNPJ_NOT_MEI',
      'CNPJ_MUNICIPALITY_UNKNOWN',
    ],
  })
  code: string
  @ApiProperty({ enum: ['critical', 'warning', 'info'] })
  severity: 'critical' | 'warning' | 'info'
  @ApiProperty({ example: 'A Receita Federal não mostra este CNPJ como MEI.' })
  message: string
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    example: { situacaoCadastral: 'BAIXADA' },
  })
  data?: Record<string, unknown>
}

export class CnpjLookupResponseModel {
  @ApiProperty({ example: '11222333000181' }) cnpj: string
  @ApiProperty({ example: 'JOAO DA SILVA 12345678909' }) razaoSocial: string
  @ApiProperty({ type: String, nullable: true }) nomeFantasia: string | null
  @ApiProperty({ type: String, nullable: true, example: 'ATIVA' })
  situacaoCadastral: string | null
  @ApiProperty({ type: RegimeModel }) mei: RegimeModel
  @ApiProperty({ type: RegimeModel }) simples: RegimeModel
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3550308',
    description: 'Código IBGE (7 dígitos): o mesmo do codigoMunicipio da empresa',
  })
  codigoMunicipio: string | null
  @ApiProperty({ type: String, nullable: true, example: 'SAO PAULO' })
  municipio: string | null
  @ApiProperty({ type: String, nullable: true, example: 'SP' })
  uf: string | null
  @ApiProperty({ type: EnderecoModel }) endereco: EnderecoModel
  @ApiProperty({ type: String, nullable: true }) email: string | null
  @ApiProperty({
    type: String,
    nullable: true,
    description: '10 ou 11 dígitos, pronto para o campo telefone',
  })
  telefone: string | null
  @ApiProperty({ type: CnaeModel, nullable: true })
  cnaePrincipal: CnaeModel | null
  @ApiProperty({ type: String, nullable: true }) naturezaJuridica: string | null
  @ApiProperty({
    type: [LookupAlertModel],
    description:
      'Avisos para mostrar ao usuário. Nunca bloqueiam: a base pública pode estar defasada.',
  })
  alertas: LookupAlertModel[]
}

export class CepLookupResponseModel {
  @ApiProperty({ example: '01310100' }) cep: string
  @ApiProperty({ example: 'SP' }) uf: string
  @ApiProperty({ example: 'São Paulo' }) cidade: string
  @ApiProperty({ type: String, nullable: true }) bairro: string | null
  @ApiProperty({ type: String, nullable: true }) logradouro: string | null
  @ApiProperty({ type: String, nullable: true, example: '3550308' })
  codigoMunicipio: string | null
}

export class MunicipioModel {
  @ApiProperty({ example: '3550308' }) codigo: string
  @ApiProperty({ example: 'SAO PAULO' }) nome: string
}

export class MunicipiosResponseModel {
  @ApiProperty({ example: 'SP' }) uf: string
  @ApiProperty({ type: [MunicipioModel] }) municipios: MunicipioModel[]
}

export class FeriadoModel {
  @ApiProperty({ example: '2026-11-20' }) data: string
  @ApiProperty({ example: 'Dia da consciência negra' }) nome: string
  @ApiProperty({ example: 'national' }) tipo: string
}

export class FeriadosResponseModel {
  @ApiProperty({ example: 2026 }) ano: number
  @ApiProperty({ type: [FeriadoModel] }) feriados: FeriadoModel[]
}
