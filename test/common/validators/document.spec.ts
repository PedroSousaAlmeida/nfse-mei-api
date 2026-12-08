import { describe, expect, it } from 'bun:test'
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'
import {
  IsCnpj,
  IsCpfOrCnpj,
  isValidCnpj,
  isValidCpf,
  normalizeDocument,
  toDocument,
} from '@/common/validators/document'

describe('isValidCpf / isValidCnpj', () => {
  it('accepts valid documents', () => {
    expect(isValidCpf('12345678909')).toBe(true)
    expect(isValidCpf('52998224725')).toBe(true)
    expect(isValidCnpj('11222333000181')).toBe(true)
    expect(isValidCnpj('11444777000161')).toBe(true)
  })

  it('rejects wrong check digits, repeated sequences, wrong length and non-digits', () => {
    expect(isValidCpf('12345678900')).toBe(false)
    expect(isValidCpf('11111111111')).toBe(false)
    expect(isValidCpf('1234567890')).toBe(false)
    expect(isValidCpf('123.456.789-09')).toBe(false)
    expect(isValidCnpj('12345678000199')).toBe(false)
    expect(isValidCnpj('00000000000000')).toBe(false)
    expect(isValidCnpj('1122233300018')).toBe(false)
  })
})

describe('CNPJ alfanumérico (IN RFB 2.229/2024)', () => {
  it('aceita CNPJ com letras nos 12 primeiros caracteres e DV numérico calculado por ASCII − 48', () => {
    expect(isValidCnpj('12ABC34501DE35')).toBe(true)
  })

  it('aceita CNPJ alfanumérico cujo DV dá 0 (resto menor que 2)', () => {
    expect(isValidCnpj('ZC123456789006')).toBe(true)
  })

  it('toDocument (o @Transform dos DTOs) normaliza o valor recebido', () => {
    expect(toDocument({ value: ' 9z8y7x6w5v4348 ' })).toBe('9Z8Y7X6W5V4348')
  })

  it('o CNPJ numérico continua válido pela mesma regra', () => {
    expect(isValidCnpj('11222333000181')).toBe(true)
  })

  it('recusa DV errado, letra no DV, minúscula (normalização é dos DTOs) e caractere fora de A-Z/0-9', () => {
    expect(isValidCnpj('12ABC34501DE36')).toBe(false)
    expect(isValidCnpj('12ABC34501DE3A')).toBe(false)
    expect(isValidCnpj('12abc34501de35')).toBe(false)
    expect(isValidCnpj('12ABC34501D-35')).toBe(false)
    expect(isValidCnpj('12ÁBC34501DE35')).toBe(false)
  })

  it('normalizeDocument apara e põe em maiúsculas; não mexe em quem não é texto', () => {
    expect(normalizeDocument(' 12abc34501de35 ')).toBe('12ABC34501DE35')
    expect(normalizeDocument(null)).toBeNull()
    // Só espaços fica como veio: não vira '' (que é falsy) e o validador recusa.
    expect(normalizeDocument('   ')).toBe('   ')
    expect(normalizeDocument(42)).toBe(42)
  })
})

class Doc {
  @IsCpfOrCnpj()
  documento!: string
}
class Cnpj {
  @IsCnpj()
  cnpj!: string
}

describe('decorators', () => {
  it('IsCpfOrCnpj accepts a CPF or a CNPJ and rejects the rest with a clear message', () => {
    expect(
      validateSync(plainToInstance(Doc, { documento: '12345678909' }))
    ).toHaveLength(0)
    expect(
      validateSync(plainToInstance(Doc, { documento: '11222333000181' }))
    ).toHaveLength(0)
    const errors = validateSync(
      plainToInstance(Doc, { documento: '12345678000199' })
    )
    expect(errors).toHaveLength(1)
    expect(Object.values(errors[0].constraints!)[0]).toBe(
      'documento must be a valid CPF or CNPJ'
    )
  })

  it('IsCnpj rejects a valid CPF', () => {
    expect(
      validateSync(plainToInstance(Cnpj, { cnpj: '11222333000181' }))
    ).toHaveLength(0)
    const errors = validateSync(plainToInstance(Cnpj, { cnpj: '12345678909' }))
    expect(Object.values(errors[0].constraints!)[0]).toBe(
      'cnpj must be a valid CNPJ'
    )
  })

  it('IsCpfOrCnpj aceita CNPJ alfanumérico', () => {
    expect(
      validateSync(plainToInstance(Doc, { documento: '12ABC34501DE35' }))
    ).toHaveLength(0)
  })
})
