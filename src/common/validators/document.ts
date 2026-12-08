import { registerDecorator, type ValidationOptions } from 'class-validator'

function checkDigit(digits: number[], weights: number[]): number {
  const sum = digits.reduce((acc, d, i) => acc + d * weights[i], 0)
  const mod = sum % 11
  return mod < 2 ? 0 : 11 - mod
}

function allSame(value: string): boolean {
  return /^(\d)\1+$/.test(value)
}

/** CPF: 11 digits, mod-11 check digits, repeated sequences rejected. */
export function isValidCpf(value: string): boolean {
  if (!/^\d{11}$/.test(value) || allSame(value)) return false
  const d = value.split('').map(Number)
  const v1 = checkDigit(d.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2])
  const v2 = checkDigit(d.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
  return d[9] === v1 && d[10] === v2
}

/**
 * CNPJ numérico ou alfanumérico (IN RFB 2.229/2024, em vigor desde jul/2026):
 * 14 caracteres, os 12 primeiros em A-Z ou 0-9 e os 2 últimos (DV) numéricos.
 * No cálculo do DV cada caractere vale o código ASCII − 48 (0-9 continuam 0-9,
 * A = 17 … Z = 42), com os mesmos pesos e o mesmo módulo 11 de sempre.
 * Espera o valor já normalizado (maiúsculas, sem máscara): ver normalizeDocument.
 */
export function isValidCnpj(value: string): boolean {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(value) || /^(.)\1+$/.test(value)) return false
  const d = [...value].map((c) => c.charCodeAt(0) - 48)
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  const v1 = checkDigit(d.slice(0, 12), w1)
  const v2 = checkDigit(d.slice(0, 13), [6, ...w1])
  return d[12] === v1 && d[13] === v2
}

/**
 * Normaliza um documento recebido: apara e põe em maiúsculas (CNPJ alfanumérico
 * é guardado e devolvido em maiúsculas, sem máscara). Valor que não é texto
 * passa intacto, para o validador recusar; texto só com espaços também.
 */
export function normalizeDocument(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  // Só espaços fica como veio: virar '' (falsy) esconderia o campo de quem
  // checa presença (ex.: customerId + tomadorDocumento é conflito).
  return trimmed ? trimmed.toUpperCase() : value
}

/** `@Transform` para DTOs: aplica normalizeDocument. */
export const toDocument = ({ value }: { value: unknown }) =>
  normalizeDocument(value)

export function IsCpfOrCnpj(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isCpfOrCnpj',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && (isValidCpf(value) || isValidCnpj(value)),
        defaultMessage: () => `${propertyName} must be a valid CPF or CNPJ`,
      },
    })
}

export function IsCnpj(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isCnpj',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' && isValidCnpj(value),
        defaultMessage: () => `${propertyName} must be a valid CNPJ`,
      },
    })
}
