import { describe, expect, it } from 'bun:test'
import type { ConfigService } from '@nestjs/config'
import type { Env } from '@/config/env'
import {
  BrasilApiClient,
  LookupUnavailableError,
  type FetchFn,
} from '@/modules/lookup/brasil-api.client'

// Recorte real da resposta da BrasilAPI (CNPJ de uma MEI fictícia).
const cnpjMei = {
  cnpj: '11222333000181',
  razao_social: 'JOAO DA SILVA 12345678909',
  nome_fantasia: '',
  descricao_situacao_cadastral: 'ATIVA',
  opcao_pelo_mei: true,
  data_opcao_pelo_mei: '2021-03-10',
  data_exclusao_do_mei: null,
  opcao_pelo_simples: true,
  data_opcao_pelo_simples: '2021-03-10',
  data_exclusao_do_simples: null,
  codigo_municipio_ibge: 3550308,
  municipio: 'SAO PAULO',
  uf: 'SP',
  cep: '01310100',
  descricao_tipo_de_logradouro: 'AVENIDA',
  logradouro: 'PAULISTA',
  numero: '1000',
  complemento: 'SALA 1',
  bairro: 'BELA VISTA',
  email: 'Joao@Exemplo.com',
  ddd_telefone_1: '11987654321',
  cnae_fiscal: 6201501,
  cnae_fiscal_descricao:
    'Desenvolvimento de programas de computador sob encomenda',
  natureza_juridica: 'Empresário (Individual)',
  qsa: [{ nome_socio: 'nao deve sair' }],
}

function client(
  respond: (url: string) => Response | Promise<Response>,
  baseUrl = 'https://brasilapi.test/api'
) {
  const calls: string[] = []
  const fetchFn: FetchFn = async (url) => {
    calls.push(url)
    return respond(url)
  }
  const values: Partial<Env> = {
    BRASILAPI_URL: baseUrl,
    BRASILAPI_TIMEOUT_MS: 50,
  }
  const config = {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>
  return { api: new BrasilApiClient(config, fetchFn), calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

describe('BrasilApiClient', () => {
  it('consulta o CNPJ e traduz para os campos do MATHEO', async () => {
    const { api, calls } = client(() => json(cnpjMei))
    const data = await api.cnpj('11222333000181')

    expect(calls).toEqual(['https://brasilapi.test/api/cnpj/v1/11222333000181'])
    expect(data).toEqual({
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
        complemento: 'SALA 1',
        bairro: 'BELA VISTA',
      },
      email: 'joao@exemplo.com',
      telefone: '11987654321',
      cnaePrincipal: {
        codigo: '6201501',
        descricao: 'Desenvolvimento de programas de computador sob encomenda',
      },
      naturezaJuridica: 'Empresário (Individual)',
    })
  })

  it('não repassa sócios (QSA) nem campos fora do recorte', async () => {
    const { api } = client(() => json(cnpjMei))
    const data = await api.cnpj('11222333000181')
    expect(JSON.stringify(data)).not.toContain('nao deve sair')
  })

  it('telefone fora do formato de 10 ou 11 dígitos e município ausente viram null', async () => {
    const { api } = client(() =>
      json({ ...cnpjMei, ddd_telefone_1: '123', codigo_municipio_ibge: null })
    )
    const data = await api.cnpj('11222333000181')
    expect(data?.telefone).toBeNull()
    expect(data?.codigoMunicipio).toBeNull()
  })

  it('CNAE numérico volta com 7 dígitos (zero à esquerda) e CNAE vazio ou 0 vira null', async () => {
    const agro = client(() => json({ ...cnpjMei, cnae_fiscal: 111301 }))
    expect((await agro.api.cnpj('11222333000181'))?.cnaePrincipal?.codigo).toBe(
      '0111301'
    )
    for (const vazio of ['', '   ', 0]) {
      const { api } = client(() => json({ ...cnpjMei, cnae_fiscal: vazio }))
      expect((await api.cnpj('11222333000181'))?.cnaePrincipal).toBeNull()
    }
  })

  it('código IBGE com espaços nas pontas ainda é aceito', async () => {
    const { api } = client(() =>
      json({ ...cnpjMei, codigo_municipio_ibge: ' 3550308 ' })
    )
    expect((await api.cnpj('11222333000181'))?.codigoMunicipio).toBe('3550308')
  })

  it('razão social só com espaços é resposta inválida (503), e CEP/CNPJ saem só com dígitos', async () => {
    const semNome = client(() => json({ ...cnpjMei, razao_social: '   ' }))
    await expect(semNome.api.cnpj('11222333000181')).rejects.toBeInstanceOf(
      LookupUnavailableError
    )
    const mascarado = client(() =>
      json({ ...cnpjMei, cnpj: '11.222.333/0001-81', cep: '01310-100' })
    )
    const data = await mascarado.api.cnpj('11222333000181')
    expect(data?.cnpj).toBe('11222333000181')
    expect(data?.endereco.cep).toBe('01310100')
  })

  it('404 que não é JSON (proxy ou URL errada) é indisponibilidade, não "não existe"', async () => {
    const { api } = client(
      () =>
        new Response('<html>Not Found</html>', {
          status: 404,
          headers: { 'content-type': 'text/html' },
        })
    )
    await expect(api.cnpj('11222333000181')).rejects.toBeInstanceOf(
      LookupUnavailableError
    )
  })

  it('aceita URL base com barra no final', async () => {
    const { api, calls } = client(
      () => json(cnpjMei),
      'https://brasilapi.test/api/'
    )
    await api.cnpj('11222333000181')
    expect(calls[0]).toBe('https://brasilapi.test/api/cnpj/v1/11222333000181')
  })

  it('CNPJ que a BrasilAPI não conhece (404) devolve null', async () => {
    const { api } = client(() => json({ message: 'CNPJ não encontrado' }, 404))
    expect(await api.cnpj('11222333000181')).toBeNull()
  })

  it('erro 5xx, rede fora ou resposta fora do formato viram LookupUnavailableError', async () => {
    const casos: (() => Response | Promise<Response>)[] = [
      () => json({ message: 'erro' }, 502),
      () => Promise.reject(new TypeError('fetch failed')),
      () => json({ sem: 'campos' }),
      () => new Response('<html>', { status: 200 }),
    ]
    for (const caso of casos) {
      const { api } = client(caso)
      await expect(api.cnpj('11222333000181')).rejects.toBeInstanceOf(
        LookupUnavailableError
      )
    }
  })

  it('timeout aborta a chamada e vira LookupUnavailableError', async () => {
    const values: Partial<Env> = {
      BRASILAPI_URL: 'https://brasilapi.test/api',
      BRASILAPI_TIMEOUT_MS: 20,
    }
    const config = {
      get: (key: keyof Env) => values[key],
    } as unknown as ConfigService<Env, true>
    const lento: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason))
      })
    const api = new BrasilApiClient(config, lento)
    await expect(api.cnpj('11222333000181')).rejects.toBeInstanceOf(
      LookupUnavailableError
    )
  })

  it('consulta o CEP e traz o código IBGE da cidade', async () => {
    const { api, calls } = client(() =>
      json({
        cep: '01310100',
        state: 'SP',
        city: 'São Paulo',
        neighborhood: 'Bela Vista',
        street: 'Avenida Paulista',
        service: 'open-cep',
        ibge: { city: '3550308', state: '35' },
      })
    )
    expect(await api.cep('01310100')).toEqual({
      cep: '01310100',
      uf: 'SP',
      cidade: 'São Paulo',
      bairro: 'Bela Vista',
      logradouro: 'Avenida Paulista',
      codigoMunicipio: '3550308',
    })
    expect(calls[0]).toBe('https://brasilapi.test/api/cep/v2/01310100')
  })

  it('CEP com código IBGE numérico não derruba a consulta', async () => {
    const { api } = client(() =>
      json({
        cep: '01310-100',
        state: 'SP',
        city: 'São Paulo',
        ibge: { city: 3550308 },
      })
    )
    expect(await api.cep('01310100')).toMatchObject({
      cep: '01310100',
      codigoMunicipio: '3550308',
    })
  })

  it('CEP inexistente (404) devolve null', async () => {
    const { api } = client(() => json({ message: 'not found' }, 404))
    expect(await api.cep('00000000')).toBeNull()
  })

  it('lista os municípios da UF com o código IBGE', async () => {
    const { api, calls } = client(() =>
      json([
        { nome: 'ADAMANTINA', codigo_ibge: '3500105' },
        { nome: 'ADOLFO', codigo_ibge: '3500204' },
      ])
    )
    expect(await api.municipios('SP')).toEqual([
      { codigo: '3500105', nome: 'ADAMANTINA' },
      { codigo: '3500204', nome: 'ADOLFO' },
    ])
    expect(calls[0]).toBe('https://brasilapi.test/api/ibge/municipios/v1/SP')
  })

  it('municípios: apara nomes e códigos, descarta código que não tem 7 dígitos', async () => {
    const { api } = client(() =>
      json([
        { nome: ' ADAMANTINA ', codigo_ibge: ' 3500105 ' },
        { nome: 'QUEBRADO', codigo_ibge: '123' },
        { nome: 'ADOLFO', codigo_ibge: 3500204 },
      ])
    )
    expect(await api.municipios('SP')).toEqual([
      { codigo: '3500105', nome: 'ADAMANTINA' },
      { codigo: '3500204', nome: 'ADOLFO' },
    ])
  })

  it('lista de municípios vazia, ou 404 para uma UF válida, é indisponibilidade', async () => {
    for (const resposta of [() => json([]), () => json({ message: 'x' }, 404)]) {
      const { api } = client(resposta)
      await expect(api.municipios('SP')).rejects.toBeInstanceOf(
        LookupUnavailableError
      )
    }
  })

  it('lista os feriados nacionais do ano, descartando datas fora do formato', async () => {
    const { api, calls } = client(() =>
      json([
        {
          date: '2026-11-20',
          name: 'Dia da consciência negra',
          type: 'national',
        },
        { date: 'amanhã', name: 'quebrado', type: 'national' },
        { date: '2026-12-25', name: 'Natal', type: 'national' },
      ])
    )
    expect(await api.feriados(2026)).toEqual([
      { data: '2026-11-20', nome: 'Dia da consciência negra', tipo: 'national' },
      { data: '2026-12-25', nome: 'Natal', tipo: 'national' },
    ])
    expect(calls[0]).toBe('https://brasilapi.test/api/feriados/v1/2026')
  })

  it('feriados: lista vazia ou 404 para um ano válido é indisponibilidade', async () => {
    for (const resposta of [() => json([]), () => json({ message: 'x' }, 404)]) {
      const { api } = client(resposta)
      await expect(api.feriados(2026)).rejects.toBeInstanceOf(
        LookupUnavailableError
      )
    }
  })

  it('CNPJ alfanumérico na resposta mantém as letras, em maiúsculas e sem máscara', async () => {
    const { api } = client(() => json({ ...cnpjMei, cnpj: '12.abc.345/01de-35' }))
    expect((await api.cnpj('12ABC34501DE35'))?.cnpj).toBe('12ABC34501DE35')
  })
})
