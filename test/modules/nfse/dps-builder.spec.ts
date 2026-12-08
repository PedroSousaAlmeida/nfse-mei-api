import { describe, expect, it } from 'bun:test'
import {
  buildCancelEventXml,
  buildDpsXml,
  escapeXml,
  formatDateTimeBr,
} from '@/modules/nfse/dps-builder'
import type { DpsData } from '@/modules/nfse/nfse-gateway'

const dps: DpsData = {
  ambiente: 'homologacao',
  serie: '1',
  numero: 7,
  dataEmissao: new Date('2026-09-11T13:00:00Z'),
  prestador: {
    cnpj: '12345678000199',
    inscricaoMunicipal: '123',
    codigoMunicipio: '3550308',
  },
  tomador: { documento: '12345678909', nome: 'Cliente & Cia', email: 'c@x.com' },
  servico: {
    codigoTributacao: '01.01.01',
    descricao: 'Consultoria <TI>',
    valor: '150.00',
  },
}

describe('buildDpsXml', () => {
  it('builds a 45-char Id: DPS + cMun(7) + tpInsc(1) + inscricao(14) + serie(5) + numero(15)', () => {
    const { id } = buildDpsXml(dps)
    expect(id).toBe('DPS355030821234567800019900001000000000000007')
    expect(id).toHaveLength(45)
  })

  it('contains the mandatory DPS fields with the national namespace', () => {
    const { xml, id } = buildDpsXml(dps)
    expect(xml).toContain(
      '<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00">'
    )
    expect(xml).toContain(`<infDPS Id="${id}">`)
    expect(xml).toContain('<tpAmb>2</tpAmb>')
    expect(xml).toContain('<serie>1</serie>')
    expect(xml).toContain('<nDPS>7</nDPS>')
    expect(xml).toContain('<cLocEmi>3550308</cLocEmi>')
    expect(xml).toContain('<prest><CNPJ>12345678000199</CNPJ><IM>123</IM>')
    expect(xml).toContain('<opSimpNac>2</opSimpNac>')
    expect(xml).toContain('<toma><CPF>12345678909</CPF>')
    expect(xml).toContain('<cTribNac>010101</cTribNac>')
    expect(xml).toContain('<vServ>150.00</vServ>')
    expect(xml).toContain('<dhEmi>2026-09-11T10:00:00-03:00</dhEmi>')
    expect(xml).toContain('<dCompet>2026-09-11</dCompet>')
  })

  it('em produção põe o cNBS depois do xDescServ (ordem do XSD v1.01 de produção)', () => {
    const { xml } = buildDpsXml({
      ...dps,
      ambiente: 'producao',
      servico: { ...dps.servico, codigoNbs: '1.1502.10.00' },
    })
    expect(xml).toContain(
      '<cServ><cTribNac>010101</cTribNac><xDescServ>Consultoria &lt;TI&gt;</xDescServ><cNBS>115021000</cNBS></cServ>'
    )
  })

  it('põe o cNBS só com dígitos entre cTribNac e xDescServ em homologação (ordem da produção restrita)', () => {
    const { xml } = buildDpsXml({
      ...dps,
      servico: { ...dps.servico, codigoNbs: '1.1502.10.00' },
    })
    expect(xml).toContain(
      '<cServ><cTribNac>010101</cTribNac><cNBS>115021000</cNBS><xDescServ>'
    )
  })

  it('omite o cNBS quando a nota não tem NBS', () => {
    const { xml } = buildDpsXml(dps)
    expect(xml).not.toContain('<cNBS>')
    expect(xml).toContain('<cServ><cTribNac>010101</cTribNac><xDescServ>')
  })

  it('recusa NBS que não tem 9 dígitos', () => {
    expect(() =>
      buildDpsXml({ ...dps, servico: { ...dps.servico, codigoNbs: '1.1502.10' } })
    ).toThrow('servico.codigoNbs (stripped) must have exactly 9 digits')
  })

  it('uses <CNPJ> for a 14-digit tomador and omits <IM> when absent', () => {
    const { xml } = buildDpsXml({
      ...dps,
      prestador: { ...dps.prestador, inscricaoMunicipal: null },
      tomador: { documento: '98765432000100', nome: 'Empresa' },
    })
    expect(xml).toContain('<toma><CNPJ>98765432000100</CNPJ>')
    expect(xml).not.toContain('<IM>')
  })

  it('uses tpAmb 1 for producao and escapes text', () => {
    const { xml } = buildDpsXml({ ...dps, ambiente: 'producao' })
    expect(xml).toContain('<tpAmb>1</tpAmb>')
    expect(xml).toContain('<xNome>Cliente &amp; Cia</xNome>')
    expect(xml).toContain('<xDescServ>Consultoria &lt;TI&gt;</xDescServ>')
  })

  it('throws for an 8-digit codigoMunicipio (must be exactly 7)', () => {
    expect(() =>
      buildDpsXml({
        ...dps,
        prestador: { ...dps.prestador, codigoMunicipio: '35503081' },
      })
    ).toThrow('must have exactly 7 digits')
  })

  it('throws for a 16-digit numero (must be at most 15)', () => {
    expect(() => buildDpsXml({ ...dps, numero: 10 ** 15 })).toThrow(
      'must have at most 15 digits'
    )
  })

  it('throws for valor without two decimal places', () => {
    expect(() =>
      buildDpsXml({ ...dps, servico: { ...dps.servico, valor: '10' } })
    ).toThrow('must match format')
  })
})

describe('buildCancelEventXml', () => {
  it('builds the pedRegEvento with e101101 and a PRE id', () => {
    const chave = '1'.repeat(50)
    const { id, xml } = buildCancelEventXml({
      ambiente: 'homologacao',
      chaveAcesso: chave,
      cnpjAutor: '12345678000199',
      motivo: 'Erro de digitação',
      dataEvento: new Date('2026-09-11T13:00:00Z'),
    })
    expect(id).toBe(`PRE${chave}101101001`)
    expect(xml).toContain(
      '<pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00">'
    )
    expect(xml).toContain(`<infPedReg Id="${id}">`)
    expect(xml).toContain(`<chNFSe>${chave}</chNFSe>`)
    expect(xml).toContain(
      '<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>9</cMotivo><xMotivo>Erro de digitação</xMotivo></e101101>'
    )
  })

  it('throws for a 49-char chaveAcesso (must be exactly 50)', () => {
    const chave = '1'.repeat(49)
    expect(() =>
      buildCancelEventXml({
        ambiente: 'homologacao',
        chaveAcesso: chave,
        cnpjAutor: '12345678000199',
        motivo: 'Erro',
        dataEvento: new Date('2026-09-11T13:00:00Z'),
      })
    ).toThrow('must have exactly 50 characters')
  })
})

describe('CNPJ alfanumérico (NT 009/2026: CNPJ vira texto no leiaute)', () => {
  const alfa: DpsData = {
    ...dps,
    prestador: { ...dps.prestador, cnpj: 'AB1CD234EF5610' },
    tomador: { documento: '9Z8Y7X6W5V4348', nome: 'Cliente Alfa' },
  }

  it('monta o Id e as tags com CNPJ alfanumérico do prestador e do tomador', () => {
    const { id, xml } = buildDpsXml(alfa)
    expect(id).toBe('DPS35503082AB1CD234EF561000001000000000000007')
    expect(id).toHaveLength(45)
    expect(xml).toContain('<CNPJ>AB1CD234EF5610</CNPJ>')
    expect(xml).toContain('<CNPJ>9Z8Y7X6W5V4348</CNPJ>')
  })

  it('tomador com 11 dígitos continua CPF; CNPJ fora do formato é recusado', () => {
    expect(buildDpsXml(dps).xml).toContain('<CPF>12345678909</CPF>')
    expect(() =>
      buildDpsXml({ ...dps, tomador: { documento: '9Z8Y7X6W5V43AB', nome: 'x' } })
    ).toThrow('tomador.documento')
    expect(() =>
      buildDpsXml({
        ...dps,
        prestador: { ...dps.prestador, cnpj: 'ab1cd234ef5610' },
      })
    ).toThrow('prestador.cnpj')
  })

  it('evento de cancelamento aceita chave de acesso e CNPJ do autor com letras', () => {
    const chave = '3550308' + '2' + 'AB1CD234EF5610' + '0'.repeat(28)
    const { xml } = buildCancelEventXml({
      ambiente: 'homologacao',
      chaveAcesso: chave,
      cnpjAutor: 'AB1CD234EF5610',
      motivo: 'Erro de digitação',
      dataEvento: new Date('2026-09-11T13:00:00Z'),
    })
    expect(xml).toContain('<CNPJAutor>AB1CD234EF5610</CNPJAutor>')
    expect(xml).toContain(chave)
  })
})

describe('helpers', () => {
  it('formatDateTimeBr renders São Paulo local time with offset', () => {
    expect(formatDateTimeBr(new Date('2026-01-15T03:05:09Z'))).toBe(
      '2026-01-15T00:05:09-03:00'
    )
  })

  it('escapeXml escapes the five XML entities', () => {
    expect(escapeXml(`a&b<c>"d'`)).toBe('a&amp;b&lt;c&gt;&quot;d&apos;')
  })
})
