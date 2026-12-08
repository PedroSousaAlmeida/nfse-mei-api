import { describe, expect, it } from 'bun:test'
import type { TaxTables } from '@/modules/tax-codes/tax-tables'
import {
  assertOfficialUrl,
  diffTables,
  fetchOfficial,
  findLatestLink,
  MAX_DOWNLOAD_BYTES,
  readLimited,
  runUpdate,
  versionKey,
} from '../../scripts/tax-tables-update'

const BASE = 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica'
const PAGE_B = `${BASE}/documentacao-atual`
const PAGE_VIII = `${BASE}/rtc`
const ANEXO_B = `${PAGE_B}/anexo-b-nbs2-lista-servico-nacional-snnfse-v1.01-20260122.xlsx`
const ANEXO_VIII = `${PAGE_VIII}/anexo_viii-tabela-correlacao-v01-02-00-20261026.xlsx`
const B_PATTERN = /anexo[-_]b[-_]nbs2[^/]*\.xlsx$/i
const VIII_PATTERN = /anexo[-_]viii[-_]tabela[-_]correlacao[^/]*\.xlsx$/i

const page = (...links: string[]) =>
  `<html><body>${links.map((l) => `<a href="${l}">baixar</a>`).join('')}</body></html>`

const tables = (overrides: Partial<TaxTables> = {}): TaxTables => ({
  sources: [
    'anexo-b-nbs2-lista-servico-nacional-snnfse-v1.01-20260122.xlsx',
    'anexo_viii-tabela-correlacao-v01-02-00-20261026.xlsx',
  ],
  services: [
    { code: '010101', description: 'Análise de sistemas.', group: null },
    { code: '010201', description: 'Programação.', group: null },
  ],
  nbs: [{ code: '115021000', description: 'Aplicativos' }],
  correlation: { '0101': ['115021000'] },
  ...overrides,
})

/** Portal falso: cada teste monta as próprias páginas. */
function portal(pages: Record<string, string>) {
  const downloaded: string[] = []
  return {
    downloaded,
    fetchText: async (url: string) => {
      const html = pages[url]
      if (html === undefined) throw new Error(`unexpected ${url}`)
      return html
    },
    download: async (url: string) => {
      downloaded.push(url)
      return `/tmp/${url.split('/').pop()}`
    },
  }
}

describe('versionKey', () => {
  it('lê a versão com ponto ou hífen, completa até 3 partes e põe a data no fim', () => {
    expect(versionKey('anexo-b-v1.01-20260122.xlsx')).toEqual([1, 1, 0, 20260122])
    expect(versionKey('anexo_viii-v01-02-00-20261026.xlsx')).toEqual([
      1, 2, 0, 20261026,
    ])
    expect(versionKey('anexoviii_ibscbs_v1-01-00.xlsx')).toEqual([1, 1, 0, 0])
  })
})

describe('assertOfficialUrl', () => {
  it('aceita só https em www.gov.br, dentro de /nfse/', () => {
    expect(() => assertOfficialUrl(ANEXO_B)).not.toThrow()
    for (const url of [
      ANEXO_B.replace('https:', 'http:'),
      'https://evil.example/nfse/anexo-b-nbs2-v9.xlsx',
      'https://www.gov.br/outro/anexo-b-nbs2-v9.xlsx',
    ]) {
      expect(() => assertOfficialUrl(url)).toThrow('not an official NFS-e URL')
    }
  })
})

describe('findLatestLink', () => {
  it('escolhe a versão mais nova da mesma série, ignorando a série antiga do Anexo VIII', () => {
    const html = page(
      `${PAGE_VIII}/anexoviii-correlacaoitemnbsindopcclasstrib_ibscbs_v9-00-00.xlsx`,
      ANEXO_VIII,
      `${PAGE_VIII}/anexo_viii-tabela-correlacao-v01-01-00-20260601.xlsx`,
      `${PAGE_VIII}/anexovii-indop_ibscbs_v1-03-00-nt009.xlsx`
    )
    expect(findLatestLink(html, VIII_PATTERN, PAGE_VIII)).toBe(ANEXO_VIII)
  })

  it('com a mesma versão, desempata pela data', () => {
    const older = ANEXO_B.replace('20260122', '20251210')
    expect(findLatestLink(page(older, ANEXO_B), B_PATTERN, PAGE_B)).toBe(ANEXO_B)
  })

  it('resolve link relativo e com aspas simples a partir da página', () => {
    const html = `<a href='/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/anexo-b-nbs2-lista-servico-nacional-snnfse-v1.01-20260122.xlsx'>x</a>`
    expect(findLatestLink(html, B_PATTERN, PAGE_B)).toBe(ANEXO_B)
  })

  it('ignora link de outro site ou sem https, mesmo com o nome certo', () => {
    const html = page(
      'https://evil.example/nfse/anexo-b-nbs2-lista-servico-nacional-snnfse-v9.99-20991231.xlsx',
      ANEXO_B.replace('v1.01', 'v9.99').replace('https:', 'http:'),
      ANEXO_B
    )
    expect(findLatestLink(html, B_PATTERN, PAGE_B)).toBe(ANEXO_B)
  })

  it('devolve o link quando a página repete o mesmo arquivo', () => {
    expect(findLatestLink(page(ANEXO_B, ANEXO_B), B_PATTERN, PAGE_B)).toBe(
      ANEXO_B
    )
  })

  it('falha com mensagem clara quando a página não tem o link', () => {
    expect(() => findLatestLink(page(), VIII_PATTERN, PAGE_VIII)).toThrow(
      'no link matching'
    )
  })
})

describe('diffTables', () => {
  it('lista o que entrou, saiu e mudou de descrição ou de grupo', () => {
    const before = tables()
    const after = tables({
      sources: ['anexo-b-v1.02.xlsx', before.sources[1]],
      services: [
        {
          code: '010101',
          description: 'Análise e desenvolvimento.',
          group: 'Informática',
        },
        { code: '010301', description: 'Processamento de dados.', group: null },
      ],
      nbs: [
        { code: '115021000', description: 'Aplicativos' },
        { code: '115022000', description: 'Aplicativos personalizados' },
      ],
      correlation: { '0101': ['115021000', '115022000'] },
    })

    const summary = diffTables(before, after)

    expect(summary).toContain('`anexo-b-v1.02.xlsx`')
    expect(summary).toContain('(sem mudança)')
    expect(summary).toContain('+ 01.03.01 Processamento de dados.')
    expect(summary).toContain('- 01.02.01 Programação.')
    expect(summary).toContain(
      '~ 01.01.01 Análise de sistemas. → Análise e desenvolvimento.'
    )
    expect(summary).toContain('~ 01.01.01 grupo: — → Informática')
    expect(summary).toContain('+ 1.1502.20.00 Aplicativos personalizados')
    expect(summary).toContain('Correlação: 1 item mudou')
  })

  it('conta item da correlação que saiu', () => {
    const summary = diffTables(tables(), tables({ correlation: {} }))
    expect(summary).toContain('Correlação: 1 item mudou')
  })

  it('avisa que código removido passa a ser recusado na emissão', () => {
    const after = tables({ services: [tables().services[0]] })
    expect(diffTables(tables(), after)).toContain('TAX_CODE_NOT_FOUND')
  })

  it('tira a crase do texto do portal, para não fechar o bloco de código', () => {
    const after = tables({
      services: [
        ...tables().services,
        { code: '010401', description: 'Teste ``` [x](http://y)', group: null },
      ],
    })
    const summary = diffTables(tables(), after)
    expect(summary).not.toContain('Teste ```')
    expect(summary).toContain("Teste ''' [x](http://y)")
  })

  it('corta cada lista em 100 linhas e diz quantas ficaram de fora', () => {
    const services = Array.from({ length: 130 }, (_, i) => ({
      code: String(10101 + i).padStart(6, '0'),
      description: `Serviço ${i}`,
      group: null,
    }))
    const summary = diffTables(tables({ services: [] }), tables({ services }))
    expect(summary).toContain('… e mais 30')
    expect(summary.match(/^\+ /gm)).toHaveLength(100)
  })

  it('fica abaixo do limite de corpo de issue do GitHub mesmo com descrições longas', () => {
    const long = 'x'.repeat(2_000)
    const before = tables({
      services: Array.from({ length: 100 }, (_, i) => ({
        code: String(10101 + i).padStart(6, '0'),
        description: `${long}a`,
        group: null,
      })),
    })
    const after = tables({
      services: before.services.map((s) => ({ ...s, description: `${long}b` })),
    })
    const summary = diffTables(before, after)
    expect(summary.length).toBeLessThan(60_000)
    expect(summary).toContain('resumo cortado')
  })
})

describe('runUpdate', () => {
  const NEW_B = ANEXO_B.replace('v1.01-20260122', 'v1.02-20261201')

  it('não baixa nada quando o portal ainda está nas versões do JSON', async () => {
    const p = portal({ [PAGE_B]: page(ANEXO_B), [PAGE_VIII]: page(ANEXO_VIII) })

    const result = await runUpdate({
      current: tables(),
      ...p,
      build: () => tables(),
    })

    expect(result).toEqual({ changed: false })
    expect(p.downloaded).toEqual([])
  })

  it('com versão nova, baixa as duas planilhas e devolve as tabelas e o resumo', async () => {
    const p = portal({
      [PAGE_B]: page(ANEXO_B, NEW_B),
      [PAGE_VIII]: page(ANEXO_VIII),
    })
    const next = tables({
      sources: [NEW_B.split('/').pop() ?? '', tables().sources[1]],
    })

    const result = await runUpdate({ current: tables(), ...p, build: () => next })

    expect(p.downloaded).toEqual([NEW_B, ANEXO_VIII])
    expect(result.changed).toBe(true)
    if (!result.changed) throw new Error('unreachable')
    expect(result.tables).toBe(next)
    expect(result.summary).toContain('v1.02-20261201')
  })

  it('não volta para uma versão mais velha que a do JSON', async () => {
    const p = portal({
      [PAGE_B]: page(ANEXO_B.replace('v1.01-20260122', 'v1.00-20251210')),
      [PAGE_VIII]: page(ANEXO_VIII),
    })

    const result = await runUpdate({
      current: tables(),
      ...p,
      build: () => tables(),
    })

    expect(result.changed).toBe(false)
    if (result.changed) throw new Error('unreachable')
    expect(result.reason).toContain('older')
    expect(p.downloaded).toEqual([])
  })

  it('recusa tabela vazia, que indica mudança no layout da planilha', async () => {
    const p = portal({ [PAGE_B]: page(NEW_B), [PAGE_VIII]: page(ANEXO_VIII) })
    await expect(
      runUpdate({
        current: tables(),
        ...p,
        build: () => tables({ services: [] }),
      })
    ).rejects.toThrow('0 services')
  })

  it('recusa quando some mais de 20% dos códigos de uma vez', async () => {
    const services = Array.from({ length: 10 }, (_, i) => ({
      code: String(10101 + i).padStart(6, '0'),
      description: `Serviço ${i}`,
      group: null,
    }))
    const p = portal({ [PAGE_B]: page(NEW_B), [PAGE_VIII]: page(ANEXO_VIII) })
    await expect(
      runUpdate({
        current: tables({ services }),
        ...p,
        build: () => tables({ services: services.slice(0, 7) }),
      })
    ).rejects.toThrow('3 of 10 services removed')
  })
})

describe('fetchOfficial', () => {
  it('manda User-Agent de navegador e devolve a resposta', async () => {
    let headers: HeadersInit | undefined
    const fake = (async (_url: string, init?: RequestInit) => {
      headers = init?.headers
      return new Response('ok')
    }) as typeof fetch

    const response = await fetchOfficial(ANEXO_B, fake)

    expect(await response.text()).toBe('ok')
    expect(headers).toMatchObject({
      'User-Agent': expect.stringContaining('Mozilla'),
    })
  })

  it('falha com o status quando o portal não responde 2xx', async () => {
    const fake = (async () =>
      new Response('fora', { status: 503 })) as unknown as typeof fetch
    await expect(fetchOfficial(ANEXO_B, fake)).rejects.toThrow('→ 503')
  })

  it('recusa URL fora do portal antes de chamar a rede', async () => {
    let called = false
    const fake = (async () => {
      called = true
      return new Response('x')
    }) as unknown as typeof fetch
    await expect(
      fetchOfficial('https://evil.example/nfse/x.xlsx', fake)
    ).rejects.toThrow('not an official NFS-e URL')
    expect(called).toBe(false)
  })

  it('recusa redirect para fora do portal', async () => {
    const response = new Response('x')
    Object.defineProperty(response, 'url', {
      value: 'https://evil.example/nfse/x.xlsx',
    })
    const fake = (async () => response) as unknown as typeof fetch
    await expect(fetchOfficial(ANEXO_B, fake)).rejects.toThrow(
      'not an official NFS-e URL'
    )
  })
})

describe('readLimited', () => {
  it('lê o corpo inteiro abaixo do limite', async () => {
    const body = await readLimited(new Response('planilha'), 100)
    expect(body.toString()).toBe('planilha')
  })

  it('recusa arquivo acima do limite, pelo Content-Length ou contando os bytes', async () => {
    const declared = new Response('x', {
      headers: { 'Content-Length': String(MAX_DOWNLOAD_BYTES + 1) },
    })
    await expect(readLimited(declared)).rejects.toThrow('larger than')
    await expect(readLimited(new Response('0123456789'), 5)).rejects.toThrow(
      'larger than 5 bytes'
    )
  })
})
