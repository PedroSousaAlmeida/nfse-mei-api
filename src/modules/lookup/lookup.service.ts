import {
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import {
  BrasilApiClient,
  LookupUnavailableError,
  type CepData,
  type CnpjData,
  type FeriadoData,
  type MunicipioData,
} from './brasil-api.client'
import { TtlCache } from './ttl-cache'

export const LOOKUP_CLOCK = Symbol('LOOKUP_CLOCK')

/** Faixa de anos aceita em GET /lookup/feriados. */
export const FERIADOS_ANO_MIN = 1900
export const FERIADOS_ANO_MAX = 2199
const FERIADOS_ANOS = FERIADOS_ANO_MAX - FERIADOS_ANO_MIN + 1

const HOUR = 3600_000
const TTL = {
  cnpj: 24 * HOUR,
  cep: 7 * 24 * HOUR,
  municipios: 30 * 24 * HOUR,
  feriados: 30 * 24 * HOUR,
  notFound: HOUR,
}

export type LookupAlertCode =
  | 'CNPJ_INACTIVE'
  | 'CNPJ_EXCLUDED_FROM_MEI'
  | 'CNPJ_NOT_MEI'
  | 'CNPJ_MUNICIPALITY_UNKNOWN'

export interface LookupAlert {
  code: LookupAlertCode
  severity: 'critical' | 'warning' | 'info'
  message: string
  data?: Record<string, unknown>
}

export type CnpjLookup = CnpjData & { alertas: LookupAlert[] }

/**
 * Consultas públicas para preencher formulários (onboarding e tomador). Não
 * bloqueia nada: a base da BrasilAPI vem dos dados abertos da Receita e pode
 * estar defasada (uma MEI recém-aberta pode ainda não aparecer). Os avisos
 * ficam para o front mostrar.
 */
@Injectable()
export class LookupService {
  private readonly cnpjCache: TtlCache<CnpjData | null>
  private readonly cepCache: TtlCache<CepData | null>
  private readonly municipiosCache: TtlCache<MunicipioData[]>
  private readonly feriadosCache: TtlCache<FeriadoData[]>

  constructor(
    private readonly client: BrasilApiClient,
    @Inject(LOOKUP_CLOCK) now: () => number
  ) {
    this.cnpjCache = new TtlCache(5000, now)
    this.cepCache = new TtlCache(5000, now)
    this.municipiosCache = new TtlCache(30, now)
    // Cobre todos os anos aceitos pela rota (1900 a 2199): girar anos não expulsa
    // o ano corrente, que o GET /alerts de todos os usuários usa.
    this.feriadosCache = new TtlCache(FERIADOS_ANOS, now)
  }

  async cnpj(cnpj: string): Promise<CnpjLookup> {
    const data = await this.cached(this.cnpjCache, cnpj, TTL.cnpj, () =>
      this.client.cnpj(cnpj)
    )
    if (!data) throw new NotFoundException('CNPJ not found')
    return { ...data, alertas: alertsFor(data) }
  }

  async cep(cep: string): Promise<CepData> {
    const data = await this.cached(this.cepCache, cep, TTL.cep, () =>
      this.client.cep(cep)
    )
    if (!data) throw new NotFoundException('CEP not found')
    return data
  }

  /** Só resultado válido entra no cache; UF validada nunca é "não existe". */
  async municipios(
    uf: string
  ): Promise<{ uf: string; municipios: MunicipioData[] }> {
    const hit = this.municipiosCache.get(uf)
    if (hit) return { uf, municipios: hit }
    try {
      const municipios = await this.client.municipios(uf)
      this.municipiosCache.set(uf, municipios, TTL.municipios)
      return { uf, municipios }
    } catch (error) {
      throw unavailable(error)
    }
  }

  /** Feriados nacionais do ano; só resultado válido entra no cache. */
  async feriados(ano: number): Promise<{ ano: number; feriados: FeriadoData[] }> {
    const key = String(ano)
    const hit = this.feriadosCache.get(key)
    if (hit) return { ano, feriados: hit }
    try {
      const feriados = await this.client.feriados(ano)
      this.feriadosCache.set(key, feriados, TTL.feriados)
      return { ano, feriados }
    } catch (error) {
      throw unavailable(error)
    }
  }

  /** Resultado e "não existe" ficam em cache; indisponibilidade não. */
  private async cached<T>(
    cache: TtlCache<T | null>,
    key: string,
    ttlMs: number,
    load: () => Promise<T | null>
  ): Promise<T | null> {
    const hit = cache.get(key)
    if (hit !== undefined) return hit
    try {
      const value = await load()
      cache.set(key, value, value === null ? TTL.notFound : ttlMs)
      return value
    } catch (error) {
      throw unavailable(error)
    }
  }
}

function unavailable(error: unknown): unknown {
  return error instanceof LookupUnavailableError ?
      new ServiceUnavailableException(
        'Lookup service unavailable; fill the fields manually'
      )
    : error
}

function alertsFor(data: CnpjData): LookupAlert[] {
  const alerts: LookupAlert[] = []
  if (data.situacaoCadastral && data.situacaoCadastral !== 'ATIVA') {
    alerts.push({
      code: 'CNPJ_INACTIVE',
      severity: 'critical',
      message: `Este CNPJ está com situação cadastral ${data.situacaoCadastral} na Receita Federal.`,
      data: { situacaoCadastral: data.situacaoCadastral },
    })
  }
  if (!data.mei.optante && wasExcluded(data.mei)) {
    alerts.push({
      code: 'CNPJ_EXCLUDED_FROM_MEI',
      severity: 'warning',
      message: `Este CNPJ foi excluído do MEI em ${brDate(data.mei.dataExclusao)}.`,
      data: { dataExclusao: data.mei.dataExclusao },
    })
  } else if (!data.mei.optante) {
    alerts.push({
      code: 'CNPJ_NOT_MEI',
      severity: 'warning',
      message:
        'A Receita Federal não mostra este CNPJ como MEI. Se você abriu a MEI há pouco, a base pública pode ainda não ter atualizado.',
    })
  }
  if (!data.codigoMunicipio) {
    alerts.push({
      code: 'CNPJ_MUNICIPALITY_UNKNOWN',
      severity: 'info',
      message: 'Não foi possível identificar o município. Escolha na lista.',
    })
  }
  return alerts
}

/**
 * Excluída de fato só quando a exclusão vem depois da opção. A base da Receita
 * registra opção e exclusão na mesma data para quem nunca chegou a ser MEI
 * (ex.: bancos com opcao 2009-07-01 e exclusao 2009-07-01).
 */
function wasExcluded(mei: {
  dataOpcao: string | null
  dataExclusao: string | null
}) {
  if (!mei.dataExclusao) return false
  return !mei.dataOpcao || mei.dataExclusao > mei.dataOpcao
}

/** `2025-12-31` → `31/12/2025` (datas da BrasilAPI vêm em ISO). */
function brDate(iso: string | null): string {
  const match = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[3]}/${match[2]}/${match[1]}` : (iso ?? '')
}
