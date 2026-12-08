import 'reflect-metadata'
import { describe, expect, it } from 'bun:test'
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'
import { CreateInvoiceDto } from '@/modules/invoices/dto/create-invoice.dto'

const base = {
  tomadorDocumento: '12345678909',
  tomadorNome: 'Cliente',
  descricao: 'Serviço',
  valor: 10,
  codigoTributacao: '01.01.01',
}

const nbsErrors = (codigoNbs: unknown) => {
  const dto = plainToInstance(CreateInvoiceDto, { ...base, codigoNbs })
  return {
    dto,
    errors: validateSync(dto).filter((e) => e.property === 'codigoNbs'),
  }
}

describe('CreateInvoiceDto.codigoNbs', () => {
  it('aceita a NBS com máscara e espaços em volta, guardando sem os espaços', () => {
    const { dto, errors } = nbsErrors(' 1.1502.10.00 ')
    expect(errors).toHaveLength(0)
    expect(dto.codigoNbs).toBe('1.1502.10.00')
  })

  it('aplica a máscara oficial na NBS de 9 dígitos', () => {
    const { dto, errors } = nbsErrors(' 115021000 ')
    expect(errors).toHaveLength(0)
    expect(dto.codigoNbs).toBe('1.1502.10.00')
  })

  it('recusa NBS incompleta', () => {
    expect(nbsErrors('1.1502').errors).toHaveLength(1)
  })
})
