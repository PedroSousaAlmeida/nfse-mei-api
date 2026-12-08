/**
 * Converte as planilhas oficiais do Portal da NFS-e no JSON que a API carrega
 * em memória (src/modules/tax-codes/data/tax-tables.json):
 *   - Anexo B: lista de serviços nacional (cTribNac, 6 dígitos) e NBS v2.0
 *     (cNBS, folhas de 9 dígitos);
 *   - Anexo VIII: correlação item da LC 116 × NBS (só sugestão, não é regra).
 *
 * Usage: bun run tax-tables <anexo-b.xlsx> <anexo-viii.xlsx>
 * Downloads: https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica
 * Precisa do `unzip` no PATH (o .xlsx é um zip de XMLs).
 */
import { DOMParser, type Element } from '@xmldom/xmldom'
import { writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import type {
  NbsEntry,
  ServiceEntry,
  TaxTables,
} from '../src/modules/tax-codes/tax-tables'

export type Row = (string | null)[]

export const OUTPUT_PATH = 'src/modules/tax-codes/data/tax-tables.json'

/** XFD, a última coluna do Excel. */
const MAX_COLUMN_INDEX = 16_383
const SHEET_SERVICES = 'LISTA.SERV.NAC.'
const SHEET_NBS = 'LISTA.NBS_v2.0'
const SHEET_CORRELATION = 'tabela geral'

const digits = (value: string | null | undefined) =>
  (value ?? '').replace(/\D/g, '')
const clean = (value: string | null | undefined) =>
  (value ?? '').replace(/\s+/g, ' ').trim()

function elements(parent: Element, name: string): Element[] {
  return Array.from(parent.getElementsByTagName(name))
}

/** Texto da célula: os <t> fora do <rPh>, que guarda só a leitura fonética. */
function textOf(parent: Element): string {
  return elements(parent, 't')
    .filter((t) => (t.parentNode as Element | null)?.localName !== 'rPh')
    .map((t) => t.textContent ?? '')
    .join('')
}

function columnIndex(ref: string): number {
  const letters = ref.replace(/\d+$/, '')
  let index = 0
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64)
  return index - 1
}

export function parseSharedStrings(xml: string): string[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  return elements(doc.documentElement as Element, 'si').map(textOf)
}

export function parseSheetXml(xml: string, shared: string[]): Row[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  return elements(doc.documentElement as Element, 'row').map((row) => {
    const out: Row = []
    for (const cell of elements(row, 'c')) {
      // O r é opcional no OOXML: sem ele, a célula vem logo depois da anterior.
      const ref = cell.getAttribute('r')
      const index = ref ? columnIndex(ref) : out.length
      // Planilha adulterada (r="ZZZZZZZ1") não pode encher a memória com colunas vazias.
      if (index > MAX_COLUMN_INDEX) throw new Error(`cell ${ref} is beyond XFD`)
      const type = cell.getAttribute('t')
      const raw = elements(cell, 'v')[0]?.textContent ?? null
      const value =
        type === 's' ? (shared[Number(raw)] ?? null)
        : type === 'inlineStr' ? textOf(cell)
        : raw
      while (out.length < index) out.push(null)
      out[index] = value
    }
    return out
  })
}

export function parseServices(rows: Row[]): ServiceEntry[] {
  const services: ServiceEntry[] = []
  // O grupo é a linha "item.0.0" (sem código) e só vale para o próprio item.
  const groups = new Map<string, string>()
  for (const [code, item, subitem, , description] of rows.slice(1)) {
    if (!code && item && subitem === '0') groups.set(item, clean(description))
    if (!code || !clean(description)) continue
    services.push({
      code: digits(code).padStart(6, '0'),
      description: clean(description),
      group: groups.get(item ?? '') ?? null,
    })
  }
  return services
}

export function parseNbs(rows: Row[]): NbsEntry[] {
  return rows
    .slice(1)
    .filter(
      ([code, description]) =>
        digits(code).length === 9 && clean(description) !== ''
    )
    .map(([code, description]) => ({
      code: digits(code),
      description: clean(description),
    }))
}

export function parseCorrelation(rows: Row[]): Record<string, string[]> {
  const correlation: Record<string, string[]> = {}
  let item = ''
  for (const [rawItem, , rawNbs] of rows.slice(1)) {
    if (rawItem) item = digits(rawItem)
    const nbs = digits(rawNbs)
    if (!item || nbs.length !== 9) continue
    const list = (correlation[item] ??= [])
    if (!list.includes(nbs)) list.push(nbs)
  }
  return correlation
}

function unzipEntry(file: string, entry: string): string {
  const result = Bun.spawnSync(['unzip', '-p', file, entry])
  if (result.exitCode !== 0) throw new Error(`${entry} not found in ${file}`)
  return result.stdout.toString()
}

/** Lê as abas de um .xlsx pelo nome, resolvendo o arquivo de cada aba pelo rels. */
export function readWorkbook(file: string): Map<string, Row[]> {
  const parser = new DOMParser()
  const workbook = parser.parseFromString(
    unzipEntry(file, 'xl/workbook.xml'),
    'text/xml'
  ).documentElement as Element
  const rels = parser.parseFromString(
    unzipEntry(file, 'xl/_rels/workbook.xml.rels'),
    'text/xml'
  ).documentElement as Element
  const targets = new Map(
    elements(rels, 'Relationship').map((r) => [
      r.getAttribute('Id'),
      r.getAttribute('Target')?.replace(/^\/?(xl\/)?/, 'xl/') ?? '',
    ])
  )
  const shared = parseSharedStrings(unzipEntry(file, 'xl/sharedStrings.xml'))
  const sheets = new Map<string, Row[]>()
  for (const sheet of elements(workbook, 'sheet')) {
    const target = targets.get(sheet.getAttribute('r:id'))
    if (!target) continue
    sheets.set(
      sheet.getAttribute('name') ?? '',
      parseSheetXml(unzipEntry(file, target), shared)
    )
  }
  return sheets
}

function sheet(sheets: Map<string, Row[]>, name: string, file: string): Row[] {
  const rows = sheets.get(name)
  if (!rows) throw new Error(`sheet "${name}" not found in ${file}`)
  return rows
}

export function buildTaxTables(anexoB: string, anexoViii: string): TaxTables {
  const b = readWorkbook(anexoB)
  const viii = readWorkbook(anexoViii)
  const services = parseServices(sheet(b, SHEET_SERVICES, anexoB))
  const nbs = parseNbs(sheet(b, SHEET_NBS, anexoB))
  const known = new Set(nbs.map((n) => n.code))
  const dropped = new Set<string>()
  const correlation: Record<string, string[]> = {}
  for (const [item, list] of Object.entries(
    parseCorrelation(sheet(viii, SHEET_CORRELATION, anexoViii))
  )) {
    // Só sugere NBS que a emissão aceita (as duas tabelas têm versões diferentes).
    list.filter((c) => !known.has(c)).forEach((c) => dropped.add(c))
    const valid = list.filter((c) => known.has(c))
    if (valid.length > 0) correlation[item] = valid
  }
  if (dropped.size > 0) {
    console.warn(
      `${dropped.size} NBS of Anexo VIII are not in Anexo B and were dropped: ${[...dropped].join(', ')}`
    )
  }
  return {
    sources: [basename(anexoB), basename(anexoViii)],
    services,
    nbs,
    correlation,
  }
}

if (import.meta.main) {
  const [anexoB, anexoViii] = process.argv.slice(2)
  if (!anexoB || !anexoViii) {
    console.error('Usage: bun run tax-tables <anexo-b.xlsx> <anexo-viii.xlsx>')
    process.exit(1)
  }
  const tables = buildTaxTables(anexoB, anexoViii)
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(tables, null, 2)}\n`)
  console.log(
    `${OUTPUT_PATH}: ${tables.services.length} services, ${tables.nbs.length} NBS, ${Object.keys(tables.correlation).length} correlated items`
  )
}
