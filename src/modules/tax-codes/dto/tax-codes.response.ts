import { ApiProperty } from '@nestjs/swagger'

export class TaxServiceModel {
  @ApiProperty({ example: '01.01.01', description: 'cTribNac (NN.NN.NN)' })
  codigo: string
  @ApiProperty({ example: 'Análise e desenvolvimento de sistemas.' })
  descricao: string
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Serviços de Informática e congêneres.',
    description: 'Item da LC 116 a que o serviço pertence',
  })
  grupo: string | null
}

export class NbsModel {
  @ApiProperty({ example: '1.1502.10.00', description: 'cNBS (N.NNNN.NN.NN)' })
  codigo: string
  @ApiProperty({
    example:
      'Serviços de projeto, desenvolvimento e instalação de aplicativos e programas não personalizados (não customizados)',
  })
  descricao: string
}

export class TaxServiceDetailModel extends TaxServiceModel {
  @ApiProperty({
    type: [NbsModel],
    description:
      'NBS sugeridas pelo Anexo VIII para o subitem. Só sugestão: a emissão aceita qualquer NBS da tabela oficial.',
  })
  nbsSugeridas: NbsModel[]
}
