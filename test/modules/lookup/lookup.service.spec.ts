import { describe, expect, it, mock } from 'bun:test'
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import {
  LookupUnavailableError,
  type BrasilApiClient,
  type CnpjData,
} from '@/modules/lookup/brasil-api.client'
import { LookupService } from '@/modules/lookup/lookup.service'

const mei: CnpjData = {
  cnpj: '11222333000181',
  razaoSocial: 'JOAO DA SILVA 12345678909',
  nomeFantasia: null,
  situacaoCadastral: 'ATIVA',
  mei: { optante: true, dataOpcao: '2021-03-10', dataExclusao: null },
  simples: { optante: true, dataOpcao: '2021-03-10', dataExclusao: null },
  codigoMunicipio: '3550308',
  municipio: 'SAO PAULO',
  uf: 'SP',
  endereco: {
    cep: '01310100',
    logradouro: 'AVENIDA PAULISTA',
    numero: '1000',
    complemento: null,
    bairro: 'BELA VISTA',
  },
  email: 'joao@exemplo.com',
  telefone: '11987654321',
  cnaePrincipal: { codigo: '6201501', descricao: 'Software' },
  naturezaJuridica: 'Empresário (Individual)',
}

function build(
  overrides: Partial<
    Record<'cnpj' | 'cep' | 'municipios' | 'feriados', ReturnType<typeof mock>>
  > = {}
) {
  let now = 1_000_000
  const client = {
    cnpj: overrides.cnpj ?? mock(async () => mei),
    cep: overrides.cep ?? mock(async () => null),
    municipios: overrides.municipios ?? mock(async () => []),
    feriados: overrides.feriados ?? mock(async () => []),
  }
  const service = new LookupService(
    client as unknown as BrasilApiClient,
    () => now
  )
  return {
    service,
    client,
    advance: (ms: number) => {
      now += ms
    },
  }
}

const codes = (r: { alertas: { code: string }[] }) => r.alertas.map((a) => a.code)

describe('LookupService', () => {
  it('MEI ativa: devolve os dados e nenhum aviso', async () => {
    const { service } = build()
    const result = await service.cnpj('11222333000181')
    expect(result).toMatchObject({
      razaoSocial: mei.razaoSocial,
      codigoMunicipio: '3550308',
    })
    expect(result.alertas).toEqual([])
  })

  it('empresa que não é MEI gera o aviso CNPJ_NOT_MEI', async () => {
    const { service } = build({
      cnpj: mock(async () => ({
        ...mei,
        mei: { optante: false, dataOpcao: null, dataExclusao: null },
      })),
    })
    expect(codes(await service.cnpj('11222333000181'))).toEqual(['CNPJ_NOT_MEI'])
  })

  it('empresa excluída do MEI gera CNPJ_EXCLUDED_FROM_MEI com a data', async () => {
    const { service } = build({
      cnpj: mock(async () => ({
        ...mei,
        mei: {
          optante: false,
          dataOpcao: '2020-01-01',
          dataExclusao: '2025-12-31',
        },
      })),
    })
    const result = await service.cnpj('11222333000181')
    expect(codes(result)).toEqual(['CNPJ_EXCLUDED_FROM_MEI'])
    expect(result.alertas[0]).toMatchObject({
      severity: 'warning',
      message: 'Este CNPJ foi excluído do MEI em 31/12/2025.',
      data: { dataExclusao: '2025-12-31' },
    })
  })

  it('opção e exclusão do MEI na mesma data (artefato da base da Receita) contam como nunca ter sido MEI', async () => {
    const { service } = build({
      cnpj: mock(async () => ({
        ...mei,
        mei: {
          optante: false,
          dataOpcao: '2009-07-01',
          dataExclusao: '2009-07-01',
        },
      })),
    })
    expect(codes(await service.cnpj('11222333000181'))).toEqual(['CNPJ_NOT_MEI'])
  })

  it('CNPJ que não está ATIVA gera CNPJ_INACTIVE (crítico) antes dos outros avisos', async () => {
    const { service } = build({
      cnpj: mock(async () => ({
        ...mei,
        situacaoCadastral: 'BAIXADA',
        mei: { optante: false, dataOpcao: null, dataExclusao: null },
      })),
    })
    const result = await service.cnpj('11222333000181')
    expect(codes(result)).toEqual(['CNPJ_INACTIVE', 'CNPJ_NOT_MEI'])
    expect(result.alertas[0]).toMatchObject({
      severity: 'critical',
      data: { situacaoCadastral: 'BAIXADA' },
    })
  })

  it('sem código IBGE do município avisa para escolher na mão', async () => {
    const { service } = build({
      cnpj: mock(async () => ({ ...mei, codigoMunicipio: null })),
    })
    expect(codes(await service.cnpj('11222333000181'))).toEqual([
      'CNPJ_MUNICIPALITY_UNKNOWN',
    ])
  })

  it('CNPJ desconhecido responde 404', async () => {
    const { service } = build({ cnpj: mock(async () => null) })
    await expect(service.cnpj('11222333000181')).rejects.toBeInstanceOf(
      NotFoundException
    )
  })

  it('BrasilAPI fora do ar responde 503 para o front liberar o preenchimento manual', async () => {
    const { service } = build({
      cnpj: mock(async () => {
        throw new LookupUnavailableError('down')
      }),
    })
    await expect(service.cnpj('11222333000181')).rejects.toBeInstanceOf(
      ServiceUnavailableException
    )
  })

  it('guarda o CNPJ em cache por 24h e consulta de novo depois', async () => {
    const { service, client, advance } = build()
    await service.cnpj('11222333000181')
    advance(24 * 3600_000 - 1)
    await service.cnpj('11222333000181')
    expect(client.cnpj).toHaveBeenCalledTimes(1)

    advance(2)
    await service.cnpj('11222333000181')
    expect(client.cnpj).toHaveBeenCalledTimes(2)
  })

  it('CNPJ não encontrado fica em cache curto (1h) e continua respondendo 404', async () => {
    const { service, client, advance } = build({ cnpj: mock(async () => null) })
    await expect(service.cnpj('11222333000181')).rejects.toBeInstanceOf(
      NotFoundException
    )
    advance(3600_000 - 1)
    await expect(service.cnpj('11222333000181')).rejects.toBeInstanceOf(
      NotFoundException
    )
    expect(client.cnpj).toHaveBeenCalledTimes(1)
    advance(2)
    await expect(service.cnpj('11222333000181')).rejects.toBeInstanceOf(
      NotFoundException
    )
    expect(client.cnpj).toHaveBeenCalledTimes(2)
  })

  it('falha de rede não fica em cache: toda tentativa consulta de novo e responde 503', async () => {
    const { service, client } = build({
      cnpj: mock(async () => {
        throw new LookupUnavailableError('down')
      }),
    })
    for (let i = 0; i < 2; i++) {
      await expect(service.cnpj('11222333000181')).rejects.toBeInstanceOf(
        ServiceUnavailableException
      )
    }
    expect(client.cnpj).toHaveBeenCalledTimes(2)
  })

  it('CEP: devolve o endereço; inexistente é 404', async () => {
    const cep = {
      cep: '01310100',
      uf: 'SP',
      cidade: 'São Paulo',
      bairro: null,
      logradouro: null,
      codigoMunicipio: '3550308',
    }
    const achou = build({ cep: mock(async () => cep) })
    expect(await achou.service.cep('01310100')).toEqual(cep)
    const naoAchou = build({ cep: mock(async () => null) })
    await expect(naoAchou.service.cep('00000000')).rejects.toBeInstanceOf(
      NotFoundException
    )
  })

  it('municípios da UF ficam em cache e respondem { municipios }', async () => {
    const lista = [{ codigo: '3500105', nome: 'ADAMANTINA' }]
    const { service, client } = build({ municipios: mock(async () => lista) })
    expect(await service.municipios('SP')).toEqual({
      uf: 'SP',
      municipios: lista,
    })
    await service.municipios('SP')
    expect(client.municipios).toHaveBeenCalledTimes(1)
  })

  it('feriados do ano ficam em cache e respondem { ano, feriados }', async () => {
    const lista = [
      { data: '2026-11-20', nome: 'Consciência negra', tipo: 'national' },
    ]
    const { service, client } = build({ feriados: mock(async () => lista) })
    expect(await service.feriados(2026)).toEqual({ ano: 2026, feriados: lista })
    await service.feriados(2026)
    expect(client.feriados).toHaveBeenCalledTimes(1)
  })

  it('feriados indisponíveis respondem 503 e não ficam em cache', async () => {
    const { service, client } = build({
      feriados: mock(async () => {
        throw new LookupUnavailableError('down')
      }),
    })
    for (let i = 0; i < 2; i++) {
      await expect(service.feriados(2026)).rejects.toBeInstanceOf(
        ServiceUnavailableException
      )
    }
    expect(client.feriados).toHaveBeenCalledTimes(2)
  })

  it('girar todos os anos aceitos (1900 a 2199) não expulsa o ano corrente do cache', async () => {
    const { service, client } = build({
      feriados: mock(async (ano: number) => [
        { data: `${ano}-01-01`, nome: 'Ano novo', tipo: 'national' },
      ]),
    })
    await service.feriados(2026)
    for (let ano = 1900; ano <= 2199; ano++) await service.feriados(ano)
    const chamadas = client.feriados.mock.calls.length
    await service.feriados(2026)
    expect(client.feriados.mock.calls.length).toBe(chamadas)
  })
})
