/**
 * Confere se o Portal da NFS-e publicou versão nova do Anexo B ou do Anexo VIII.
 * Se publicou, baixa as planilhas, regenera o JSON das tabelas e escreve um
 * resumo em Markdown do que mudou, para virar a descrição da issue e do PR.
 *
 * Usage: bun run tax-tables:update [--summary <arquivo.md>]
 * Roda toda semana pelo workflow .github/workflows/tax-tables.yml. Nunca troca
 * a tabela sozinho em produção: o resultado sempre passa por um PR revisado.
 */
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  formatNbsCode,
  formatServiceCode,
  type TaxTables,
} from '../src/modules/tax-codes/tax-tables'
import { buildTaxTables, OUTPUT_PATH } from './tax-tables'

const BASE = 'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica'
const SOURCES = [
  {
    page: `${BASE}/documentacao-atual`,
    pattern: /anexo[-_]b[-_]nbs2[^/]*\.xlsx$/i,
  },
  {
    // Só a série "tabela-correlacao": a página também lista a série antiga
    // "correlacaoitemnbsindopcclasstrib", com outro layout.
    page: `${BASE}/rtc`,
    pattern: /anexo[-_]viii[-_]tabela[-_]correlacao[^/]*\.xlsx$/i,
  },
] as const
const MAX_LINES = 100
/** Duas listas de até 20 mil caracteres ficam longe do limite de 65.536 da issue. */
const MAX_SECTION_CHARS = 20_000
const MAX_DESCRIPTION_CHARS = 300
/** Mais que isso de códigos sumindo de uma vez é planilha lida errado, não revisão. */
const MAX_REMOVED_RATIO = 0.2
const FETCH_TIMEOUT_MS = 60_000
/** As planilhas reais têm menos de 1 MB e as páginas cerca de 100 KB. */
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024

/**
 * Chave de ordenação do nome do arquivo: a versão (v1.01, v01-02-00) completada
 * até 3 partes e, no fim, a data AAAAMMDD (0 quando não tem).
 */
export function versionKey(name: string): number[] {
  const version = name.match(/v(\d{1,3}(?:[.-]\d{1,3}(?!\d))+)/i)?.[1] ?? '0'
  const parts = version.split(/[.-]/).map(Number)
  while (parts.length < 3) parts.push(0)
  const date = name.match(/(?<!\d)(\d{8})(?!\d)/)?.[1]
  return [...parts, date ? Number(date) : 0]
}

function compareKeys(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** Só baixa do próprio portal: https, www.gov.br, dentro de /nfse/. */
export function assertOfficialUrl(url: string): void {
  const parsed = new URL(url)
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'www.gov.br' ||
    !parsed.pathname.startsWith('/nfse/')
  ) {
    throw new Error(`${url} is not an official NFS-e URL`)
  }
}

function isOfficial(url: string): boolean {
  try {
    assertOfficialUrl(url)
    return true
  } catch {
    return false
  }
}

/**
 * O link .xlsx mais novo da página que casa com o padrão. Resolve link relativo
 * pela URL da página e ignora qualquer link fora do portal.
 */
export function findLatestLink(
  html: string,
  pattern: RegExp,
  pageUrl: string
): string {
  const links = [...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)]
    .map((match) => {
      try {
        return new URL(match[1], pageUrl)
      } catch {
        return null
      }
    })
    .filter(
      (url): url is URL =>
        url !== null && isOfficial(url.href) && pattern.test(url.pathname)
    )
    .map((url) => url.href)
  if (links.length === 0) throw new Error(`no link matching ${pattern}`)
  return links.sort((a, b) =>
    compareKeys(versionKey(basename(a)), versionKey(basename(b)))
  )[links.length - 1]
}

/** Texto do portal no Markdown: sem crase (fecharia o bloco) e com tamanho limitado. */
function safe(text: string | null): string {
  const clean = (text ?? '—').replace(/`/g, "'")
  return clean.length > MAX_DESCRIPTION_CHARS ?
      `${clean.slice(0, MAX_DESCRIPTION_CHARS)}…`
    : clean
}

function capped(lines: string[]): string[] {
  const kept: string[] = []
  let chars = 0
  for (const line of lines) {
    if (kept.length === MAX_LINES || chars + line.length > MAX_SECTION_CHARS)
      break
    kept.push(line)
    chars += line.length + 1
  }
  if (kept.length < lines.length) {
    kept.push(
      `… e mais ${lines.length - kept.length} (resumo cortado; veja o diff do PR)`
    )
  }
  return kept
}

interface Entry {
  code: string
  description: string
  group?: string | null
}

function diffEntries(
  before: Entry[],
  after: Entry[],
  format: (code: string) => string
): { lines: string[]; removed: number } {
  const old = new Map(before.map((e) => [e.code, e]))
  const next = new Map(after.map((e) => [e.code, e]))
  const lines: string[] = []
  let removed = 0
  for (const [code, entry] of next) {
    const previous = old.get(code)
    const label = format(code)
    if (!previous) {
      lines.push(`+ ${label} ${safe(entry.description)}`)
      continue
    }
    if (previous.description !== entry.description)
      lines.push(
        `~ ${label} ${safe(previous.description)} → ${safe(entry.description)}`
      )
    if ((previous.group ?? null) !== (entry.group ?? null))
      lines.push(
        `~ ${label} grupo: ${safe(previous.group ?? null)} → ${safe(entry.group ?? null)}`
      )
  }
  for (const [code, entry] of old) {
    if (!next.has(code)) {
      removed++
      lines.push(`- ${format(code)} ${safe(entry.description)}`)
    }
  }
  return { lines, removed }
}

function section(title: string, lines: string[]): string[] {
  return [
    `### ${title}`,
    '',
    ...(lines.length ? ['```diff', ...capped(lines), '```'] : ['Sem mudanças.']),
    '',
  ]
}

/** Resumo em Markdown do que mudou entre duas versões das tabelas. */
export function diffTables(before: TaxTables, after: TaxTables): string {
  const services = diffEntries(before.services, after.services, formatServiceCode)
  const nbs = diffEntries(before.nbs, after.nbs, formatNbsCode)
  const keys = new Set([
    ...Object.keys(before.correlation),
    ...Object.keys(after.correlation),
  ])
  const correlationChanged = [...keys].filter(
    (key) =>
      JSON.stringify(before.correlation[key] ?? []) !==
      JSON.stringify(after.correlation[key] ?? [])
  ).length

  const out = [
    '## Tabelas oficiais da NFS-e',
    '',
    'Fontes:',
    ...after.sources.map((source, i) =>
      before.sources[i] === source ?
        `- \`${safe(source)}\` (sem mudança)`
      : `- \`${safe(before.sources[i] ?? null)}\` → \`${safe(source)}\``
    ),
    '',
    `Totais: ${after.services.length} serviços (antes ${before.services.length}), ${after.nbs.length} NBS (antes ${before.nbs.length}).`,
    '',
    ...section('Códigos de tributação (Anexo B)', services.lines),
    ...section('NBS (Anexo B)', nbs.lines),
    `Correlação: ${correlationChanged} ${correlationChanged === 1 ? 'item mudou' : 'itens mudaram'}.`,
  ]
  if (services.removed + nbs.removed > 0) {
    out.push(
      '',
      `> **Atenção:** ${services.removed} código(s) de tributação e ${nbs.removed} NBS saíram da tabela. Depois do merge, emitir com eles dá 422 \`TAX_CODE_NOT_FOUND\` / \`NBS_CODE_NOT_FOUND\`, e a tela de nova nota deixa de preencher o serviço da última nota quando ele saiu.`
    )
  }
  return `${out.join('\n')}\n`
}

export interface UpdateDeps {
  current: TaxTables
  fetchText(url: string): Promise<string>
  /** Baixa o arquivo e devolve o caminho local, com o mesmo nome do link. */
  download(url: string): Promise<string>
  build(anexoB: string, anexoViii: string): TaxTables
}

export type UpdateResult =
  | { changed: false; reason?: string }
  | { changed: true; tables: TaxTables; summary: string }

function assertSane(current: TaxTables, next: TaxTables): void {
  const counts = {
    services: next.services.length,
    NBS: next.nbs.length,
    'correlated items': Object.keys(next.correlation).length,
  }
  if (Object.values(counts).some((n) => n === 0)) {
    // Tabela vazia quase sempre é planilha com layout novo: melhor falhar do
    // que abrir um PR que bloquearia toda emissão.
    throw new Error(
      `refusing the new tables: ${Object.entries(counts)
        .map(([name, n]) => `${n} ${name}`)
        .join(', ')}`
    )
  }
  for (const [name, before, after] of [
    ['services', current.services, next.services],
    ['NBS', current.nbs, next.nbs],
  ] as const) {
    const kept = new Set(after.map((e) => e.code))
    const removed = before.filter((e) => !kept.has(e.code)).length
    if (before.length > 0 && removed / before.length > MAX_REMOVED_RATIO) {
      throw new Error(
        `refusing the new tables: ${removed} of ${before.length} ${name} removed; check the spreadsheet by hand`
      )
    }
  }
}

export async function runUpdate(deps: UpdateDeps): Promise<UpdateResult> {
  const links = await Promise.all(
    SOURCES.map(async ({ page, pattern }) =>
      findLatestLink(await deps.fetchText(page), pattern, page)
    )
  )
  const names = links.map((link) => basename(link))
  if (names.every((name, i) => deps.current.sources[i] === name)) {
    return { changed: false }
  }
  const older = names.find(
    (name, i) =>
      compareKeys(versionKey(name), versionKey(deps.current.sources[i] ?? '')) < 0
  )
  if (older) {
    // O portal tirou a versão nova do ar, ou o JSON foi gerado à mão com uma
    // mais nova: não regride.
    return {
      changed: false,
      reason: `the portal lists ${older}, older than the JSON's sources`,
    }
  }
  const [anexoB, anexoViii] = await Promise.all(links.map(deps.download))
  const tables = deps.build(anexoB, anexoViii)
  assertSane(deps.current, tables)
  return { changed: true, tables, summary: diffTables(deps.current, tables) }
}

/** GET no portal: só URL oficial, também depois de redirect, com timeout. */
export async function fetchOfficial(
  url: string,
  fetchFn: typeof fetch = fetch
): Promise<Response> {
  assertOfficialUrl(url)
  const response = await fetchFn(url, {
    // O portal recusa clientes sem User-Agent de navegador.
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; matheo-tax-tables)' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (response.url) assertOfficialUrl(response.url)
  if (!response.ok) throw new Error(`GET ${url} → ${response.status}`)
  return response
}

/** Lê o corpo até o limite, para um arquivo gigante não derrubar o job. */
export async function readLimited(
  response: Response,
  maxBytes = MAX_DOWNLOAD_BYTES
): Promise<Buffer> {
  const tooLarge = () => new Error(`response larger than ${maxBytes} bytes`)
  if (Number(response.headers.get('content-length') ?? 0) > maxBytes)
    throw tooLarge()
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = response.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw tooLarge()
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

if (import.meta.main) {
  const summaryIndex = process.argv.indexOf('--summary')
  const summaryPath =
    summaryIndex > -1 ? process.argv[summaryIndex + 1] : undefined
  const dir = mkdtempSync(join(tmpdir(), 'tax-tables-'))
  const result = await runUpdate({
    current: JSON.parse(readFileSync(OUTPUT_PATH, 'utf8')) as TaxTables,
    fetchText: async (url) =>
      (await readLimited(await fetchOfficial(url))).toString('utf8'),
    download: async (url) => {
      const file = join(dir, basename(new URL(url).pathname))
      writeFileSync(file, await readLimited(await fetchOfficial(url)))
      return file
    },
    build: buildTaxTables,
  })
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `changed=${result.changed}\n`)
  }
  if (!result.changed) {
    console.log(
      result.reason ?
        `Nothing to update: ${result.reason}.`
      : 'Official tables are up to date.'
    )
  } else {
    writeFileSync(OUTPUT_PATH, `${JSON.stringify(result.tables, null, 2)}\n`)
    if (summaryPath) writeFileSync(summaryPath, result.summary)
    console.log(result.summary)
  }
}
