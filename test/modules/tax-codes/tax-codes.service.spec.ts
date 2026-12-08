import { describe, expect, it } from 'bun:test'
import { NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import realTables from '@/modules/tax-codes/data/tax-tables.json'
import { TaxCodesService } from '@/modules/tax-codes/tax-codes.service'

const tables = {
  sources: ['anexo-b.xlsx'],
  services: [
    {
      code: '010101',
      description: 'Análise e desenvolvimento de sistemas.',
      group: 'Serviços de Informática e congêneres.',
    },
    {
      code: '010201',
      description: 'Programação.',
      group: 'Serviços de Informática e congêneres.',
    },
    {
      code: '170101',
      description: 'Assessoria ou consultoria de qualquer natureza.',
      group: 'Serviços de apoio técnico.',
    },
    { code: '990101', description: 'Outros serviços.', group: null },
  ],
  nbs: [
    { code: '115021000', description: 'Aplicativos não personalizados' },
    { code: '115022000', description: 'Aplicativos personalizados' },
    { code: '111031000', description: 'Bens imateriais' },
  ],
  correlation: {
    '0101': ['115021000', '115022000'],
    '990101': ['111031000'],
  },
}

const service = () => new TaxCodesService(tables)

const errorCode = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    return (
      error as { getResponse(): { details: { code: string } } }
    ).getResponse().details.code
  }
  throw new Error('expected an exception')
}

describe('TaxCodesService.searchServices', () => {
  it('busca pela descrição sem ligar para acento e maiúscula', () => {
    expect(service().searchServices('ANALISE')).toEqual([
      {
        codigo: '01.01.01',
        descricao: 'Análise e desenvolvimento de sistemas.',
        grupo: 'Serviços de Informática e congêneres.',
      },
    ])
  })

  it('exige todas as palavras, em qualquer parte da descrição ou do grupo', () => {
    const result = service().searchServices('informática programação')
    expect(result.map((s) => s.codigo)).toEqual(['01.02.01'])
  })

  it('busca pelo começo do código, com ou sem pontos', () => {
    expect(
      service()
        .searchServices('01.0')
        .map((s) => s.codigo)
    ).toEqual(['01.01.01', '01.02.01'])
    expect(
      service()
        .searchServices('1701')
        .map((s) => s.codigo)
    ).toEqual(['17.01.01'])
  })

  it('com pontos, completa o zero à esquerda de cada parte (1.01 acha 01.01.01)', () => {
    expect(
      service()
        .searchServices('1.01')
        .map((s) => s.codigo)
    ).toEqual(['01.01.01'])
    expect(
      service()
        .searchServices('1.')
        .map((s) => s.codigo)
    ).toEqual(['01.01.01', '01.02.01'])
  })

  it('sem busca devolve a lista do começo, respeitando o limite', () => {
    expect(
      service()
        .searchServices(undefined, 2)
        .map((s) => s.codigo)
    ).toEqual(['01.01.01', '01.02.01'])
  })
})

describe('TaxCodesService.findService', () => {
  it('devolve o serviço com as NBS sugeridas pelo subitem', () => {
    expect(service().findService('01.01.01')).toEqual({
      codigo: '01.01.01',
      descricao: 'Análise e desenvolvimento de sistemas.',
      grupo: 'Serviços de Informática e congêneres.',
      nbsSugeridas: [
        { codigo: '1.1502.10.00', descricao: 'Aplicativos não personalizados' },
        { codigo: '1.1502.20.00', descricao: 'Aplicativos personalizados' },
      ],
    })
  })

  it('usa a correlação pelo código completo quando ela existe (item 99)', () => {
    expect(service().findService('99.01.01').nbsSugeridas).toEqual([
      { codigo: '1.1103.10.00', descricao: 'Bens imateriais' },
    ])
  })

  it('serviço sem correlação vem com a lista de sugestões vazia', () => {
    expect(service().findService('01.02.01').nbsSugeridas).toEqual([])
  })

  it('código que não está na lista oficial dá 404 com TAX_CODE_NOT_FOUND', () => {
    expect(() => service().findService('01.01.99')).toThrow(NotFoundException)
    expect(errorCode(() => service().findService('01.01.99'))).toBe(
      'TAX_CODE_NOT_FOUND'
    )
  })
})

describe('TaxCodesService.searchNbs', () => {
  it('busca pela descrição e pelo código, com a máscara oficial na resposta', () => {
    expect(service().searchNbs('personalizados')).toEqual([
      { codigo: '1.1502.10.00', descricao: 'Aplicativos não personalizados' },
      { codigo: '1.1502.20.00', descricao: 'Aplicativos personalizados' },
    ])
    expect(
      service()
        .searchNbs('1.1103')
        .map((n) => n.codigo)
    ).toEqual(['1.1103.10.00'])
  })
})

describe('TaxCodesService.assertValid', () => {
  it('aceita código de tributação e NBS da lista oficial', () => {
    expect(() => service().assertValid('01.01.01', '1.1502.10.00')).not.toThrow()
    expect(() => service().assertValid('01.01.01')).not.toThrow()
  })

  it('aceita NBS fora da correlação: ela só sugere, não bloqueia', () => {
    expect(() => service().assertValid('01.01.01', '1.1103.10.00')).not.toThrow()
  })

  it('recusa código de tributação fora da lista com 422 TAX_CODE_NOT_FOUND', () => {
    expect(() => service().assertValid('01.01.99')).toThrow(
      UnprocessableEntityException
    )
    expect(errorCode(() => service().assertValid('01.01.99'))).toBe(
      'TAX_CODE_NOT_FOUND'
    )
  })

  it('recusa NBS fora da lista com 422 NBS_CODE_NOT_FOUND', () => {
    expect(
      errorCode(() => service().assertValid('01.01.01', '1.9999.99.99'))
    ).toBe('NBS_CODE_NOT_FOUND')
  })
})

describe('TaxCodesService com as tabelas oficiais', () => {
  it('carrega o JSON gerado e acha o desenvolvimento de sistemas com sugestões', () => {
    const result = new TaxCodesService(realTables).findService('01.01.01')
    expect(result.descricao).toBe('Análise e desenvolvimento de sistemas.')
    expect(result.nbsSugeridas.length).toBeGreaterThan(0)
  })
})
