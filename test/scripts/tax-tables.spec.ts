import { afterAll, describe, expect, it, spyOn } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildTaxTables,
  parseCorrelation,
  parseNbs,
  parseServices,
  parseSharedStrings,
  parseSheetXml,
  readWorkbook,
  type Row,
} from '../../scripts/tax-tables'

describe('parseSheetXml', () => {
  it('lê texto compartilhado, número e célula vazia na coluna certa', () => {
    const shared = ['CÓDIGO', 'Programação.']
    const xml =
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' +
      '<row r="2"><c r="A2"><v>10201</v></c><c r="C2" t="s"><v>1</v></c></row>' +
      '<row r="3"><c r="B3" t="inlineStr"><is><t>solto</t></is></c></row>' +
      '</sheetData></worksheet>'

    expect(parseSheetXml(xml, shared)).toEqual([
      ['CÓDIGO'],
      ['10201', null, 'Programação.'],
      [null, 'solto'],
    ])
  })
})

describe('parseSharedStrings', () => {
  it('junta os trechos formatados e ignora o texto fonético (rPh)', () => {
    const xml =
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<si><t>Simples</t></si>' +
      '<si><r><t>Servi</t></r><r><t>ço</t></r><rPh sb="0" eb="1"><t>セ</t></rPh></si>' +
      '</sst>'

    expect(parseSharedStrings(xml)).toEqual(['Simples', 'Serviço'])
  })
})

describe('parseSheetXml sem referência de célula', () => {
  it('põe a célula sem r na coluna seguinte à anterior', () => {
    const xml =
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row><c><v>1</v></c><c><v>2</v></c><c r="D1"><v>4</v></c><c><v>5</v></c></row>' +
      '</sheetData></worksheet>'

    expect(parseSheetXml(xml, [])).toEqual([['1', '2', null, '4', '5']])
  })
})

describe('parseServices', () => {
  it('guarda só as linhas com código, com 6 dígitos e o grupo do item', () => {
    const rows = [
      [
        'CÓDIGO DE TRIBUTAÇÃO NACIONAL',
        'ITEM',
        'SUBITEM',
        'DESDOBRO',
        'DESCRIÇÃO',
      ],
      [null, '1', '0', '0', 'Serviços de Informática e congêneres.'],
      [null, '1', '1', '0', 'Análise e desenvolvimento de sistemas.'],
      ['10101', '1', '1', '1', 'Análise e desenvolvimento de sistemas.'],
      ['990101', '99', '1', '1', ' Outros serviços. '],
    ]

    expect(parseServices(rows)).toEqual([
      {
        code: '010101',
        description: 'Análise e desenvolvimento de sistemas.',
        group: 'Serviços de Informática e congêneres.',
      },
      { code: '990101', description: 'Outros serviços.', group: null },
    ])
  })
})

describe('parseNbs', () => {
  it('guarda só as folhas de 9 dígitos, sem pontos nem espaços', () => {
    const rows = [
      ['CÓDIGO NBS', 'DESCRIÇÃO'],
      ['10101', 'Serviços de construção de edificações'],
      ['1.0101.1', 'Edificações residenciais'],
      ['1.0101.11.00 ', 'Edificações de um e dois pavimentos'],
      ['1.0101.11.1', 'Cabeçalho de 8 dígitos'],
    ]

    expect(parseNbs(rows)).toEqual([
      { code: '101011100', description: 'Edificações de um e dois pavimentos' },
    ])
  })
})

describe('linhas sem descrição', () => {
  it('descarta NBS e serviço sem descrição (a NBS 9.9999.99.99 vem vazia)', () => {
    expect(
      parseNbs([
        ['CÓDIGO NBS', 'DESCRIÇÃO'],
        ['9.9999.99.99', null],
      ])
    ).toEqual([])
    expect(
      parseServices([
        ['CÓDIGO', 'ITEM', 'SUBITEM', 'DESDOBRO', 'DESCRIÇÃO'],
        ['990101', '99', '1', '1', '  '],
      ])
    ).toEqual([])
  })
})

describe('parseSheetXml com coluna fora do limite', () => {
  it('recusa referência além da última coluna do Excel (XFD)', () => {
    const xml =
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1"><c r="ZZZZZZZ1"><v>1</v></c></row>' +
      '</sheetData></worksheet>'

    expect(() => parseSheetXml(xml, [])).toThrow('cell ZZZZZZZ1 is beyond XFD')
  })
})

describe('parseCorrelation', () => {
  it('repete o item da LC 116 nas linhas seguintes até o próximo', () => {
    const rows = [
      ['Item LC 116', 'Descrição Item', 'NBS'],
      ['01.01', 'Análise', '1.1502.10.00'],
      [null, null, '1.1502.20.00'],
      [null, null, null],
      ['01.02', 'Programação', '1.1502.30.00'],
      ['99.02.01', 'Bens imateriais', '1.1103.10.00'],
      ['99.01.01', 'Sem NBS', null],
    ]

    expect(parseCorrelation(rows)).toEqual({
      '0101': ['115021000', '115022000'],
      '0102': ['115023000'],
      '990201': ['111031000'],
    })
  })

  it('não repete NBS que aparece duas vezes no mesmo item', () => {
    const rows = [
      ['Item LC 116', 'Descrição Item', 'NBS'],
      ['01.01', 'Análise', '1.1502.10.00'],
      [null, null, '1.1502.10.00'],
    ]

    expect(parseCorrelation(rows)).toEqual({ '0101': ['115021000'] })
  })
})

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'

/** Monta um .xlsx mínimo de verdade (zip de XMLs), com textos inline nas células. */
function writeXlsx(dir: string, name: string, sheets: Record<string, Row[]>) {
  const root = join(dir, `${name}-parts`)
  mkdirSync(join(root, 'xl/_rels'), { recursive: true })
  mkdirSync(join(root, 'xl/worksheets'), { recursive: true })
  const names = Object.keys(sheets)
  writeFileSync(
    join(root, 'xl/workbook.xml'),
    `<workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
      names
        .map(
          (n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
        )
        .join('') +
      '</sheets></workbook>'
  )
  writeFileSync(
    join(root, 'xl/_rels/workbook.xml.rels'),
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      names
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`
        )
        .join('') +
      '</Relationships>'
  )
  writeFileSync(join(root, 'xl/sharedStrings.xml'), `<sst xmlns="${NS}"/>`)
  names.forEach((n, i) => {
    const rows = sheets[n]
      .map(
        (row) =>
          '<row>' +
          row
            .map((v) =>
              v === null ? '<c/>' : `<c t="inlineStr"><is><t>${v}</t></is></c>`
            )
            .join('') +
          '</row>'
      )
      .join('')
    writeFileSync(
      join(root, `xl/worksheets/sheet${i + 1}.xml`),
      `<worksheet xmlns="${NS}"><sheetData>${rows}</sheetData></worksheet>`
    )
  })
  const file = join(dir, `${name}.xlsx`)
  const zip = Bun.spawnSync(['zip', '-qr', file, 'xl'], { cwd: root })
  if (zip.exitCode !== 0) throw new Error(zip.stderr.toString())
  return file
}

describe('buildTaxTables com planilhas .xlsx', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tax-tables-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const anexoB = writeXlsx(dir, 'anexo-b', {
    'LISTA.SERV.NAC.': [
      ['CÓDIGO', 'ITEM', 'SUBITEM', 'DESDOBRO', 'DESCRIÇÃO'],
      [null, '1', '0', '0', 'Serviços de Informática.'],
      ['10101', '1', '1', '1', 'Análise de sistemas.'],
    ],
    'LISTA.NBS_v2.0': [
      ['CÓDIGO NBS', 'DESCRIÇÃO'],
      ['1.1502.10.00', 'Aplicativos'],
    ],
  })
  const anexoViii = writeXlsx(dir, 'anexo-viii', {
    'tabela geral': [
      ['Item LC 116', 'Descrição Item', 'NBS'],
      ['01.01', 'Análise', '1.1502.10.00'],
      [null, null, '1.9999.99.99'],
    ],
  })

  it('lê as abas pelo nome e só sugere NBS que existe no Anexo B', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})

    expect(buildTaxTables(anexoB, anexoViii)).toEqual({
      sources: ['anexo-b.xlsx', 'anexo-viii.xlsx'],
      services: [
        {
          code: '010101',
          description: 'Análise de sistemas.',
          group: 'Serviços de Informática.',
        },
      ],
      nbs: [{ code: '115021000', description: 'Aplicativos' }],
      correlation: { '0101': ['115021000'] },
    })
    expect(warn.mock.calls[0][0]).toContain('199999999')
    warn.mockRestore()
  })

  it('avisa qual aba falta quando a planilha não é a esperada', () => {
    expect(() => buildTaxTables(anexoViii, anexoB)).toThrow(
      'sheet "LISTA.SERV.NAC." not found'
    )
  })

  it('avisa quando o arquivo não é um .xlsx', () => {
    const notXlsx = join(dir, 'nada.xlsx')
    writeFileSync(notXlsx, 'não é zip')
    expect(() => readWorkbook(notXlsx)).toThrow('xl/workbook.xml not found')
  })
})
