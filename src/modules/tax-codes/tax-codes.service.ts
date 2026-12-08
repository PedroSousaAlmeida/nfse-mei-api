import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common'
import {
  formatNbsCode,
  formatServiceCode,
  TAX_TABLES,
  type NbsEntry,
  type ServiceEntry,
  type TaxTables,
} from './tax-tables'

export interface ServiceView {
  codigo: string
  descricao: string
  grupo: string | null
}

export interface NbsView {
  codigo: string
  descricao: string
}

export interface ServiceDetailView extends ServiceView {
  nbsSugeridas: NbsView[]
}

export const DEFAULT_LIMIT = 20

const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
const digits = (text: string) => text.replace(/\D/g, '')

/** Só dígitos, pontos e espaços: a pessoa está digitando um código. */
const isCodeQuery = (search: string) => /^[\d.\s]+$/.test(search)

/**
 * Código de serviço digitado com pontos: completa o zero à esquerda de cada
 * parte já fechada (1.01 → 0101). A última parte pode estar no meio da digitação.
 */
const serviceCodePrefix = (query: string) => {
  const parts = query.replace(/\s/g, '').split('.')
  if (parts.length === 1) return digits(query)
  const last = parts.pop() ?? ''
  return parts.map((part) => part.padStart(2, '0')).join('') + last
}

function matcher(search: string | undefined, codePrefix = digits) {
  const query = search?.trim() ?? ''
  if (!query) return () => true
  if (isCodeQuery(query)) {
    const prefix = codePrefix(query)
    return (code: string) => code.startsWith(prefix)
  }
  const words = normalize(query).split(/\s+/)
  return (_code: string, text: string) => {
    const haystack = normalize(text)
    return words.every((word) => haystack.includes(word))
  }
}

/**
 * Lista de serviços nacional, NBS e a correlação entre elas, das tabelas
 * oficiais versionadas no repo. Tudo em memória: são ~1.300 linhas.
 */
@Injectable()
export class TaxCodesService {
  private readonly services: Map<string, ServiceEntry>
  private readonly nbs: Map<string, NbsEntry>

  constructor(@Inject(TAX_TABLES) private readonly tables: TaxTables) {
    this.services = new Map(tables.services.map((s) => [s.code, s]))
    this.nbs = new Map(tables.nbs.map((n) => [n.code, n]))
  }

  searchServices(search?: string, limit = DEFAULT_LIMIT): ServiceView[] {
    const matches = matcher(search, serviceCodePrefix)
    return this.tables.services
      .filter((s) => matches(s.code, `${s.description} ${s.group ?? ''}`))
      .slice(0, limit)
      .map(toServiceView)
  }

  findService(codigo: string): ServiceDetailView {
    const entry = this.services.get(digits(codigo))
    if (!entry) {
      throw new NotFoundException({
        message: 'Tax code not found in the national service list',
        details: { code: 'TAX_CODE_NOT_FOUND' },
      })
    }
    const suggested =
      this.tables.correlation[entry.code] ??
      this.tables.correlation[entry.code.slice(0, 4)] ??
      []
    return {
      ...toServiceView(entry),
      nbsSugeridas: suggested
        .map((code) => this.nbs.get(code))
        .filter((n): n is NbsEntry => n !== undefined)
        .map(toNbsView),
    }
  }

  searchNbs(search?: string, limit = DEFAULT_LIMIT): NbsView[] {
    const matches = matcher(search)
    return this.tables.nbs
      .filter((n) => matches(n.code, n.description))
      .slice(0, limit)
      .map(toNbsView)
  }

  /**
   * Na emissão: o código de tributação e a NBS precisam existir nas tabelas
   * oficiais. A correlação do Anexo VIII é só "norteadora" e não bloqueia.
   */
  assertValid(codigoTributacao: string, codigoNbs?: string | null): void {
    if (!this.services.has(digits(codigoTributacao))) {
      throw new UnprocessableEntityException({
        message: 'codigoTributacao is not in the national service list',
        details: { code: 'TAX_CODE_NOT_FOUND' },
      })
    }
    if (codigoNbs && !this.nbs.has(digits(codigoNbs))) {
      throw new UnprocessableEntityException({
        message: 'codigoNbs is not in the NBS table',
        details: { code: 'NBS_CODE_NOT_FOUND' },
      })
    }
  }
}

function toServiceView(entry: ServiceEntry): ServiceView {
  return {
    codigo: formatServiceCode(entry.code),
    descricao: entry.description,
    grupo: entry.group,
  }
}

function toNbsView(entry: NbsEntry): NbsView {
  return { codigo: formatNbsCode(entry.code), descricao: entry.description }
}
