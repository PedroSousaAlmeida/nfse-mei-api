import { Inject, Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { z } from 'zod'
import type { Env } from '../../config/env'

export const LOOKUP_FETCH = Symbol('LOOKUP_FETCH')

/** Subconjunto do `fetch` que o client usa (injetável nos testes). */
export type FetchFn = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> }
) => Promise<Response>

/** BrasilAPI fora do ar, lenta ou respondendo fora do formato esperado. */
export class LookupUnavailableError extends Error {}

export interface RegimeData {
  optante: boolean
  dataOpcao: string | null
  dataExclusao: string | null
}

export interface CnpjData {
  cnpj: string
  razaoSocial: string
  nomeFantasia: string | null
  situacaoCadastral: string | null
  mei: RegimeData
  simples: RegimeData
  /** Código IBGE de 7 dígitos (o mesmo formato do `codigoMunicipio` da empresa). */
  codigoMunicipio: string | null
  municipio: string | null
  uf: string | null
  endereco: {
    cep: string | null
    logradouro: string | null
    numero: string | null
    complemento: string | null
    bairro: string | null
  }
  email: string | null
  telefone: string | null
  cnaePrincipal: { codigo: string; descricao: string | null } | null
  naturezaJuridica: string | null
}

export interface CepData {
  cep: string
  uf: string
  cidade: string
  bairro: string | null
  logradouro: string | null
  codigoMunicipio: string | null
}

export interface FeriadoData {
  /** `YYYY-MM-DD` */
  data: string
  nome: string
  /** `national` na BrasilAPI */
  tipo: string
}

export interface MunicipioData {
  codigo: string
  nome: string
}

const text = z.string().nullish()
const date = z.string().nullish()

// Só os campos usados. O resto da resposta (inclusive os sócios/QSA) é descartado.
const cnpjSchema = z.object({
  cnpj: z.string(),
  razao_social: z.string().trim().min(1),
  nome_fantasia: text,
  descricao_situacao_cadastral: text,
  opcao_pelo_mei: z.boolean().nullish(),
  data_opcao_pelo_mei: date,
  data_exclusao_do_mei: date,
  opcao_pelo_simples: z.boolean().nullish(),
  data_opcao_pelo_simples: date,
  data_exclusao_do_simples: date,
  codigo_municipio_ibge: z.union([z.number(), z.string()]).nullish(),
  municipio: text,
  uf: text,
  cep: text,
  descricao_tipo_de_logradouro: text,
  logradouro: text,
  numero: text,
  complemento: text,
  bairro: text,
  email: text,
  ddd_telefone_1: text,
  cnae_fiscal: z.union([z.number(), z.string()]).nullish(),
  cnae_fiscal_descricao: text,
  natureza_juridica: text,
})

const cepSchema = z.object({
  cep: z.string(),
  state: z.string().trim().min(1),
  city: z.string().trim().min(1),
  neighborhood: text,
  street: text,
  ibge: z.object({ city: z.union([z.number(), z.string()]).nullish() }).nullish(),
})

const feriadosSchema = z.array(
  z.object({ date: z.string(), name: z.string(), type: z.string() })
)

const municipiosSchema = z.array(
  z.object({ nome: z.string(), codigo_ibge: z.union([z.string(), z.number()]) })
)

/** `''` e espaços viram `null`; o resto é aparado. */
function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

function ibge(value: number | string | null | undefined): string | null {
  const digits = value === null || value === undefined ? '' : String(value).trim()
  return /^\d{7}$/.test(digits) ? digits : null
}

/** CNAE tem 7 dígitos; como número JSON perde o zero à esquerda (divisões 01–09). */
function cnae(value: number | string | null | undefined): string | null {
  const digits = value === null || value === undefined ? '' : String(value).trim()
  if (!/^\d{1,7}$/.test(digits) || /^0+$/.test(digits)) return null
  return digits.padStart(7, '0')
}

const onlyDigits = (value: string | null): string | null =>
  value ? value.replace(/\D/g, '') || null : null

/** Client da BrasilAPI. Sem chave; o CNPJ/CEP vai no path, nunca em log. */
@Injectable()
export class BrasilApiClient {
  private readonly logger = new Logger(BrasilApiClient.name)
  private readonly baseUrl: string
  private readonly timeoutMs: number

  constructor(
    config: ConfigService<Env, true>,
    @Inject(LOOKUP_FETCH) private readonly fetchFn: FetchFn
  ) {
    this.baseUrl = config
      .get('BRASILAPI_URL', { infer: true })
      .replace(/\/+$/, '')
    this.timeoutMs = config.get('BRASILAPI_TIMEOUT_MS', { infer: true })
  }

  async cnpj(cnpj: string): Promise<CnpjData | null> {
    const raw = await this.get(`/cnpj/v1/${cnpj}`, cnpjSchema, 'cnpj')
    if (!raw) return null
    const telefone = clean(raw.ddd_telefone_1)?.replace(/\D/g, '') ?? null
    const logradouro = [raw.descricao_tipo_de_logradouro, raw.logradouro]
      .map(clean)
      .filter(Boolean)
      .join(' ')
    return {
      cnpj: raw.cnpj.replace(/[\s./-]/g, '').toUpperCase(),
      razaoSocial: raw.razao_social,
      nomeFantasia: clean(raw.nome_fantasia),
      situacaoCadastral: clean(raw.descricao_situacao_cadastral),
      mei: {
        optante: raw.opcao_pelo_mei === true,
        dataOpcao: clean(raw.data_opcao_pelo_mei),
        dataExclusao: clean(raw.data_exclusao_do_mei),
      },
      simples: {
        optante: raw.opcao_pelo_simples === true,
        dataOpcao: clean(raw.data_opcao_pelo_simples),
        dataExclusao: clean(raw.data_exclusao_do_simples),
      },
      codigoMunicipio: ibge(raw.codigo_municipio_ibge),
      municipio: clean(raw.municipio),
      uf: clean(raw.uf),
      endereco: {
        cep: onlyDigits(clean(raw.cep)),
        logradouro: logradouro || null,
        numero: clean(raw.numero),
        complemento: clean(raw.complemento),
        bairro: clean(raw.bairro),
      },
      email: clean(raw.email)?.toLowerCase() ?? null,
      telefone: telefone && /^\d{10,11}$/.test(telefone) ? telefone : null,
      cnaePrincipal: cnaeOrNull(raw.cnae_fiscal, raw.cnae_fiscal_descricao),
      naturezaJuridica: clean(raw.natureza_juridica),
    }
  }

  async cep(cep: string): Promise<CepData | null> {
    const raw = await this.get(`/cep/v2/${cep}`, cepSchema, 'cep')
    if (!raw) return null
    return {
      cep: raw.cep.replace(/\D/g, ''),
      uf: raw.state,
      cidade: raw.city,
      bairro: clean(raw.neighborhood),
      logradouro: clean(raw.street),
      codigoMunicipio: ibge(raw.ibge?.city),
    }
  }

  /** A UF já foi validada: 404 ou lista vazia aqui é falha do provedor, não "não existe". */
  async municipios(uf: string): Promise<MunicipioData[]> {
    const raw = await this.get(
      `/ibge/municipios/v1/${uf}`,
      municipiosSchema,
      'municipios'
    )
    const list = (raw ?? []).flatMap((m) => {
      const codigo = ibge(m.codigo_ibge)
      const nome = m.nome.trim()
      return codigo && nome ? [{ codigo, nome }] : []
    })
    if (list.length === 0) {
      this.logger.warn('BrasilAPI municipios returned no usable entries')
      throw new LookupUnavailableError('BrasilAPI municipios empty')
    }
    return list
  }

  /** Feriados nacionais do ano. Ano já validado: 404 ou lista vazia é falha do provedor. */
  async feriados(ano: number): Promise<FeriadoData[]> {
    const raw = await this.get(`/feriados/v1/${ano}`, feriadosSchema, 'feriados')
    const list = (raw ?? []).flatMap((f) =>
      /^\d{4}-\d{2}-\d{2}$/.test(f.date) ?
        [{ data: f.date, nome: f.name.trim(), tipo: f.type }]
      : []
    )
    if (list.length === 0) {
      this.logger.warn('BrasilAPI feriados returned no usable entries')
      throw new LookupUnavailableError('BrasilAPI feriados empty')
    }
    return list
  }

  /** GET com timeout. 404 = não existe (null); qualquer outra falha = indisponível. */
  private async get<T>(
    path: string,
    schema: z.ZodType<T>,
    kind: string
  ): Promise<T | null> {
    let response: Response
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: { accept: 'application/json' },
      })
    } catch (error) {
      // Sem o documento no log: só o tipo de consulta e o motivo.
      this.logger.warn(`BrasilAPI ${kind} unreachable: ${errorName(error)}`)
      throw new LookupUnavailableError(`BrasilAPI ${kind} unreachable`)
    }
    // Só 404 com corpo JSON é "não existe": um 404 em HTML vem de proxy ou de
    // BRASILAPI_URL errada e não pode virar cache negativo.
    if (response.status === 404 && isJson(response)) return null
    if (!response.ok) {
      this.logger.warn(`BrasilAPI ${kind} answered HTTP ${response.status}`)
      throw new LookupUnavailableError(
        `BrasilAPI ${kind} HTTP ${response.status}`
      )
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      this.logger.warn(`BrasilAPI ${kind} returned a non-JSON body`)
      throw new LookupUnavailableError(`BrasilAPI ${kind} non-JSON body`)
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      this.logger.warn(`BrasilAPI ${kind} returned an unexpected shape`)
      throw new LookupUnavailableError(`BrasilAPI ${kind} unexpected shape`)
    }
    return parsed.data
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown'
}

function isJson(response: Response): boolean {
  return (response.headers.get('content-type') ?? '').includes('application/json')
}

function cnaeOrNull(
  codigo: number | string | null | undefined,
  descricao: string | null | undefined
): { codigo: string; descricao: string | null } | null {
  const value = cnae(codigo)
  return value ? { codigo: value, descricao: clean(descricao) } : null
}
