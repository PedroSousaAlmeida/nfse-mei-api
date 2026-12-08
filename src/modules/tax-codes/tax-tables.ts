/**
 * Formato do JSON gerado por scripts/tax-tables.ts a partir das planilhas
 * oficiais do Portal da NFS-e (Anexo B e Anexo VIII). Códigos só com dígitos.
 */
export interface ServiceEntry {
  /** cTribNac, 6 dígitos (item, subitem, desdobro). */
  code: string
  description: string
  /** Descrição do item da LC 116 (ex.: "Serviços de Informática e congêneres."). */
  group: string | null
}

export interface NbsEntry {
  /** cNBS, 9 dígitos. */
  code: string
  description: string
}

export interface TaxTables {
  sources: string[]
  services: ServiceEntry[]
  nbs: NbsEntry[]
  /** Chave: subitem da LC 116 (4 dígitos) ou código completo (6, item 99). */
  correlation: Record<string, string[]>
}

export const TAX_TABLES = Symbol('TAX_TABLES')

/** 010101 → 01.01.01 */
export const formatServiceCode = (code: string) =>
  code.replace(/^(\d{2})(\d{2})(\d{2})$/, '$1.$2.$3')

/** 115021000 → 1.1502.10.00 */
export const formatNbsCode = (code: string) =>
  code.replace(/^(\d)(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3.$4')
