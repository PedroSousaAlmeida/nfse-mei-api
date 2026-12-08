import { beforeEach, describe, expect, it, mock } from 'bun:test'
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Test } from '@nestjs/testing'
import { AuditService } from '@/modules/audit/audit.service'
import { CompaniesService } from '@/modules/companies/companies.service'
import { CustomersService } from '@/modules/customers/customers.service'
import {
  InvoicesService,
  fiscalPeriodStarts,
} from '@/modules/invoices/invoices.service'
import { NfseRejectedError, NfseUnavailableError } from '@/modules/nfse/errors'
import { NFSE_GATEWAY } from '@/modules/nfse/nfse-gateway'
import tables from '@/modules/tax-codes/data/tax-tables.json'
import { TaxCodesService } from '@/modules/tax-codes/tax-codes.service'
import { PrismaService } from '@/prisma/prisma.service'
import { createPrismaMock } from '../../helpers/prisma-mock'

const userId = 'user-1'
const company = {
  id: 'c1',
  userId,
  cnpj: '12345678000199',
  inscricaoMunicipal: null,
  codigoMunicipio: '3550308',
}
const certificate = {
  certPem: 'CERT',
  keyPem: 'KEY',
  chainPem: [],
  notBefore: new Date(0),
  notAfter: new Date(9e12),
  subjectCn: 'X',
}
const dto = {
  tomadorDocumento: '12345678909',
  tomadorNome: 'Cliente',
  descricao: 'Serviço',
  valor: 150,
  codigoTributacao: '01.01.01',
}
const pendingRow = {
  id: 'i1',
  companyId: 'c1',
  customerId: null,
  status: 'PENDING',
  dpsNumero: 4,
  dpsSerie: '1',
  tomadorDocumento: '12345678909',
  tomadorNome: 'Cliente',
  tomadorEmail: null,
  descricao: 'Serviço',
  valor: '150.00',
  codigoTributacao: '01.01.01',
  codigoNbs: null,
  chaveAcesso: null,
  numeroNfse: null,
  xmlDps: null,
  xmlNfse: null,
  rejectionReason: null,
  cancelledAt: null,
  cancelReason: null,
  createdAt: new Date(),
  updatedAt: new Date(),
}
const emitResult = {
  chaveAcesso: '1'.repeat(50),
  numeroNfse: '4',
  xmlDps: '<DPS/>',
  xmlNfse: '<NFSe/>',
}

describe('InvoicesService', () => {
  let service: InvoicesService
  let prisma: ReturnType<typeof createPrismaMock>
  let gateway: {
    emit: ReturnType<typeof mock>
    cancel: ReturnType<typeof mock>
    pdf: ReturnType<typeof mock>
  }
  let companies: {
    getCompanyWithCertificate: ReturnType<typeof mock>
    findMine: ReturnType<typeof mock>
  }
  let customers: {
    findEntity: ReturnType<typeof mock>
    findOrCreateByDocumento: ReturnType<typeof mock>
  }
  let audit: { record: ReturnType<typeof mock> }

  beforeEach(async () => {
    prisma = createPrismaMock()
    gateway = { emit: mock(), cancel: mock(), pdf: mock() }
    companies = {
      getCompanyWithCertificate: mock(async () => ({ company, certificate })),
      findMine: mock(async () => ({ id: 'c1' })),
    }
    customers = { findEntity: mock(), findOrCreateByDocumento: mock() }
    audit = { record: mock() }
    const moduleRef = await Test.createTestingModule({
      providers: [
        InvoicesService,
        { provide: PrismaService, useValue: prisma },
        { provide: CompaniesService, useValue: companies },
        { provide: CustomersService, useValue: customers },
        { provide: AuditService, useValue: audit },
        { provide: NFSE_GATEWAY, useValue: gateway },
        { provide: TaxCodesService, useValue: new TaxCodesService(tables) },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => (key === 'MEI_ANNUAL_LIMIT' ? 81000 : 'fake'),
          },
        },
      ],
    }).compile()
    service = moduleRef.get(InvoicesService)
  })

  describe('emit', () => {
    beforeEach(() => {
      prisma.invoice.aggregate.mockResolvedValue({ _max: { dpsNumero: 3 } })
      prisma.invoice.create.mockResolvedValue(pendingRow)
    })

    it('creates a PENDING row with the next dpsNumero, calls the gateway and marks it ISSUED', async () => {
      gateway.emit.mockResolvedValue(emitResult)
      prisma.invoice.update.mockResolvedValue({
        ...pendingRow,
        status: 'ISSUED',
        ...emitResult,
      })

      const result = await service.emit(userId, dto)

      expect(prisma.invoice.create.mock.calls[0][0].data).toMatchObject({
        companyId: 'c1',
        dpsSerie: '1',
        dpsNumero: 4,
        valor: '150.00',
        status: 'PENDING',
      })
      const [dps, cert] = gateway.emit.mock.calls[0]
      expect(dps).toMatchObject({
        ambiente: 'homologacao',
        serie: '1',
        numero: 4,
        prestador: { cnpj: '12345678000199', codigoMunicipio: '3550308' },
        servico: { valor: '150.00', codigoTributacao: '01.01.01' },
      })
      expect(cert).toBe(certificate)
      expect(prisma.invoice.update).toHaveBeenCalledWith({
        where: { id: 'i1' },
        data: { status: 'ISSUED', ...emitResult },
      })
      expect(result.status).toBe('ISSUED')
      expect(result.chaveAcesso).toBe(emitResult.chaveAcesso)
      expect(result).not.toHaveProperty('xmlDps')
      expect(result).not.toHaveProperty('xmlNfse')
    })

    it('guarda a NBS na nota e manda para o DPS', async () => {
      prisma.invoice.create.mockResolvedValue({
        ...pendingRow,
        codigoNbs: '1.1502.10.00',
      })
      gateway.emit.mockResolvedValue(emitResult)
      prisma.invoice.update.mockResolvedValue({ ...pendingRow, status: 'ISSUED' })

      await service.emit(userId, { ...dto, codigoNbs: '1.1502.10.00' })

      expect(prisma.invoice.create.mock.calls[0][0].data.codigoNbs).toBe(
        '1.1502.10.00'
      )
      expect(gateway.emit.mock.calls[0][0].servico.codigoNbs).toBe('1.1502.10.00')
    })

    it('recusa código de tributação fora da lista oficial sem criar a nota', async () => {
      const error = await service
        .emit(userId, { ...dto, codigoTributacao: '01.01.99' })
        .catch((e: unknown) => e)

      expect(error).toBeInstanceOf(UnprocessableEntityException)
      expect((error as UnprocessableEntityException).getResponse()).toMatchObject(
        { details: { code: 'TAX_CODE_NOT_FOUND' } }
      )
      expect(prisma.invoice.create).not.toHaveBeenCalled()
    })

    it('sem certificado, o erro de certificado vem antes do código inválido', async () => {
      const missing = new UnprocessableEntityException({
        message: 'Company has no certificate',
        details: { code: 'CERTIFICATE_MISSING' },
      })
      companies.getCompanyWithCertificate.mockRejectedValue(missing)

      await expect(
        service.emit(userId, { ...dto, codigoTributacao: '01.01.99' })
      ).rejects.toBe(missing)
    })

    it('recusa NBS fora da tabela oficial sem criar a nota', async () => {
      const error = await service
        .emit(userId, { ...dto, codigoNbs: '1.9999.99.99' })
        .catch((e: unknown) => e)

      expect((error as UnprocessableEntityException).getResponse()).toMatchObject(
        { details: { code: 'NBS_CODE_NOT_FOUND' } }
      )
      expect(prisma.invoice.create).not.toHaveBeenCalled()
    })

    it('starts at dpsNumero 1 when the company has no invoices', async () => {
      prisma.invoice.aggregate.mockResolvedValue({ _max: { dpsNumero: null } })
      gateway.emit.mockResolvedValue(emitResult)
      prisma.invoice.update.mockResolvedValue({ ...pendingRow, status: 'ISSUED' })
      await service.emit(userId, dto)
      expect(prisma.invoice.create.mock.calls[0][0].data.dpsNumero).toBe(1)
    })

    it('propagates 422 from CompaniesService when there is no usable certificate', async () => {
      companies.getCompanyWithCertificate.mockRejectedValue(
        new UnprocessableEntityException('no cert')
      )
      await expect(service.emit(userId, dto)).rejects.toBeInstanceOf(
        UnprocessableEntityException
      )
      expect(prisma.invoice.create).not.toHaveBeenCalled()
    })

    it('marks the row REJECTED and throws 422 when the API rejects the DPS', async () => {
      gateway.emit.mockRejectedValue(
        new NfseRejectedError('E123', 'Tomador inválido')
      )
      prisma.invoice.update.mockResolvedValue({
        ...pendingRow,
        status: 'REJECTED',
      })
      await expect(service.emit(userId, dto)).rejects.toBeInstanceOf(
        UnprocessableEntityException
      )
      expect(prisma.invoice.update).toHaveBeenCalledWith({
        where: { id: 'i1' },
        data: { status: 'REJECTED', rejectionReason: 'E123: Tomador inválido' },
      })
    })

    it('keeps the row PENDING and throws 502 when the API is unavailable', async () => {
      gateway.emit.mockRejectedValue(new NfseUnavailableError())
      await expect(service.emit(userId, dto)).rejects.toBeInstanceOf(
        BadGatewayException
      )
      expect(prisma.invoice.update).not.toHaveBeenCalled()
    })

    it('maps a dpsNumero unique-constraint race to 409', async () => {
      prisma.invoice.create.mockRejectedValue({ code: 'P2002' })
      await expect(service.emit(userId, dto)).rejects.toBeInstanceOf(
        ConflictException
      )
      expect(gateway.emit).not.toHaveBeenCalled()
    })

    it('retries the ISSUED update once and still returns ISSUED when the retry succeeds', async () => {
      gateway.emit.mockResolvedValue(emitResult)
      prisma.invoice.update.mockRejectedValueOnce(new Error('connection reset'))
      prisma.invoice.update.mockResolvedValueOnce({
        ...pendingRow,
        status: 'ISSUED',
        ...emitResult,
      })

      const result = await service.emit(userId, dto)

      expect(result.status).toBe('ISSUED')
      expect(prisma.invoice.update).toHaveBeenCalledTimes(2)
      expect(gateway.emit).toHaveBeenCalledTimes(1)
    })

    it('rethrows the original error when the ISSUED update fails twice, without calling the gateway again', async () => {
      gateway.emit.mockResolvedValue(emitResult)
      const persistError = new Error('db is down')
      prisma.invoice.update.mockRejectedValue(persistError)

      await expect(service.emit(userId, dto)).rejects.toBe(persistError)
      expect(prisma.invoice.update).toHaveBeenCalledTimes(2)
      expect(gateway.emit).toHaveBeenCalledTimes(1)
      expect(audit.record).toHaveBeenCalledWith({
        action: 'invoice.emitted',
        companyId: 'c1',
        entityType: 'invoice',
        entityId: 'i1',
        outcome: 'FAILURE',
        statusCode: 500,
        metadata: {
          dpsNumero: 4,
          chaveAcesso: emitResult.chaveAcesso,
          numeroNfse: emitResult.numeroNfse,
          persisted: false,
        },
      })
    })

    it('emits by customerId, copying the customer data and storing customerId', async () => {
      customers.findEntity.mockResolvedValue({
        id: 'cu1',
        companyId: 'c1',
        documento: '98765432000100',
        nome: 'Empresa Cliente',
        email: 'e@x.com',
      })
      prisma.invoice.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          ...pendingRow,
          ...data,
        })
      )
      gateway.emit.mockResolvedValue(emitResult)
      prisma.invoice.update.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          ...pendingRow,
          ...data,
        })
      )

      await service.emit(userId, {
        customerId: 'cu1',
        descricao: 'Serviço',
        valor: 10,
        codigoTributacao: '01.01.01',
      })

      expect(customers.findEntity).toHaveBeenCalledWith(userId, 'cu1')
      expect(prisma.invoice.create.mock.calls[0][0].data).toMatchObject({
        customerId: 'cu1',
        tomadorDocumento: '98765432000100',
        tomadorNome: 'Empresa Cliente',
        tomadorEmail: 'e@x.com',
      })
      expect(gateway.emit.mock.calls[0][0].tomador).toEqual({
        documento: '98765432000100',
        nome: 'Empresa Cliente',
        email: 'e@x.com',
      })
    })

    it('propagates 404 when the customer belongs to another company', async () => {
      customers.findEntity.mockRejectedValue(new NotFoundException())
      await expect(
        service.emit(userId, {
          customerId: 'x',
          descricao: 'S',
          valor: 1,
          codigoTributacao: '01.01.01',
        })
      ).rejects.toBeInstanceOf(NotFoundException)
      expect(prisma.invoice.create).not.toHaveBeenCalled()
    })

    it('saveCustomer creates (or reuses) the customer and stores its id', async () => {
      customers.findOrCreateByDocumento.mockResolvedValue({
        id: 'cu9',
        documento: '12345678909',
        nome: 'Cliente',
        email: null,
      })
      gateway.emit.mockResolvedValue(emitResult)
      prisma.invoice.update.mockResolvedValue({
        ...pendingRow,
        status: 'ISSUED',
        customerId: 'cu9',
      })

      await service.emit(userId, { ...dto, saveCustomer: true })

      expect(customers.findOrCreateByDocumento).toHaveBeenCalledWith('c1', {
        documento: '12345678909',
        nome: 'Cliente',
        email: null,
      })
      expect(prisma.invoice.create.mock.calls[0][0].data.customerId).toBe('cu9')
    })

    it('rejects a body with neither customerId nor tomador*, or with both', async () => {
      await expect(
        service.emit(userId, {
          descricao: 'S',
          valor: 1,
          codigoTributacao: '01.01.01',
        })
      ).rejects.toBeInstanceOf(BadRequestException)
      await expect(
        service.emit(userId, { ...dto, customerId: 'cu1' })
      ).rejects.toBeInstanceOf(BadRequestException)
      await expect(
        service.emit(userId, {
          customerId: 'cu1',
          saveCustomer: true,
          descricao: 'S',
          valor: 1,
          codigoTributacao: '01.01.01',
        })
      ).rejects.toBeInstanceOf(BadRequestException)
      expect(prisma.invoice.create).not.toHaveBeenCalled()
    })

    it('rejects customerId combined with only tomadorEmail', async () => {
      await expect(
        service.emit(userId, {
          customerId: 'cu1',
          tomadorEmail: 'x@y.com',
          descricao: 'S',
          valor: 1,
          codigoTributacao: '01.01.01',
        })
      ).rejects.toBeInstanceOf(BadRequestException)
      expect(prisma.invoice.create).not.toHaveBeenCalled()
    })
  })

  describe('countStalePending', () => {
    it('counts PENDING invoices older than the given threshold for the caller company', async () => {
      prisma.invoice.count.mockResolvedValue(2)
      const result = await service.countStalePending(userId, 10)
      expect(prisma.invoice.count).toHaveBeenCalledWith({
        where: {
          companyId: 'c1',
          status: 'PENDING',
          createdAt: { lt: expect.any(Date) },
        },
      })
      expect(result).toBe(2)
    })
  })

  describe('findAll', () => {
    it('lists only the company invoices, paginated and filtered by status', async () => {
      prisma.invoice.findMany.mockResolvedValue([pendingRow])
      prisma.invoice.count.mockResolvedValue(1)
      const result = await service.findAll(userId, {
        status: 'PENDING',
        page: 2,
        limit: 10,
      })
      expect(prisma.invoice.findMany).toHaveBeenCalledWith({
        where: { companyId: 'c1', status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
        skip: 10,
        take: 10,
      })
      expect(result).toEqual({
        data: [expect.objectContaining({ id: 'i1', valor: '150.00' })],
        page: 2,
        limit: 10,
        total: 1,
      })
    })

    it('filters by search (tomador nome/documento, numero) and by emission period', async () => {
      prisma.invoice.findMany.mockResolvedValue([])
      prisma.invoice.count.mockResolvedValue(0)
      const from = new Date('2026-09-01T03:00:00Z')
      const to = new Date('2026-09-30T03:00:00Z')
      await service.findAll(userId, {
        search: 'cli',
        from,
        to,
        page: 1,
        limit: 20,
      })
      expect(prisma.invoice.findMany.mock.calls[0][0].where).toEqual({
        companyId: 'c1',
        OR: [
          { tomadorNome: { contains: 'cli', mode: 'insensitive' } },
          { tomadorDocumento: { startsWith: 'cli', mode: 'insensitive' } },
          { numeroNfse: 'cli' },
        ],
        createdAt: { gte: from, lte: to },
      })
    })
  })

  describe('getSummary', () => {
    it('aggregates ISSUED totals for the fiscal month/year, counts by status and computes annual usage', async () => {
      prisma.invoice.aggregate
        .mockResolvedValueOnce({ _count: { _all: 2 }, _sum: { valor: '300.00' } })
        .mockResolvedValueOnce({
          _count: { _all: 10 },
          _sum: { valor: '8100.00' },
        })
      prisma.invoice.groupBy.mockResolvedValue([
        { status: 'ISSUED', _count: { _all: 10 } },
        { status: 'CANCELLED', _count: { _all: 1 } },
      ])

      const summary = await service.getSummary(userId)

      const monthWhere = prisma.invoice.aggregate.mock.calls[0][0].where
      expect(monthWhere).toMatchObject({ companyId: 'c1', status: 'ISSUED' })
      expect(monthWhere.createdAt.gte).toBeInstanceOf(Date)
      expect(prisma.invoice.groupBy).toHaveBeenCalledWith({
        by: ['status'],
        where: { companyId: 'c1' },
        _count: { _all: true },
      })
      expect(summary.month).toMatchObject({ count: 2, total: '300.00' })
      expect(summary.year).toMatchObject({ count: 10, total: '8100.00' })
      expect(summary.byStatus).toEqual({
        PENDING: 0,
        ISSUED: 10,
        REJECTED: 0,
        CANCELLED: 1,
      })
      expect(summary.annualLimit).toBe('81000.00')
      expect(summary.annualUsagePct).toBe(10)
    })

    it('handles a company with no invoices', async () => {
      prisma.invoice.aggregate.mockResolvedValue({
        _count: { _all: 0 },
        _sum: { valor: null },
      })
      prisma.invoice.groupBy.mockResolvedValue([])
      const summary = await service.getSummary(userId)
      expect(summary.month).toMatchObject({ count: 0, total: '0.00' })
      expect(summary.annualUsagePct).toBe(0)
    })
  })

  describe('fiscalPeriodStarts', () => {
    it('uses America/Sao_Paulo month and year boundaries', () => {
      // 2026-09-01T01:00Z is still Aug 31 22:00 in São Paulo
      const { monthStart, yearStart } = fiscalPeriodStarts(
        new Date('2026-09-01T01:00:00Z')
      )
      expect(monthStart.toISOString()).toBe('2026-08-01T03:00:00.000Z')
      expect(yearStart.toISOString()).toBe('2026-01-01T03:00:00.000Z')
    })
  })

  describe('findOne / getXml', () => {
    it('returns the invoice scoped to the company', async () => {
      prisma.invoice.findFirst.mockResolvedValue(pendingRow)
      const result = await service.findOne(userId, 'i1')
      expect(prisma.invoice.findFirst).toHaveBeenCalledWith({
        where: { id: 'i1', companyId: 'c1' },
      })
      expect(result.id).toBe('i1')
    })

    it('throws 404 when the invoice belongs to another company', async () => {
      prisma.invoice.findFirst.mockResolvedValue(null)
      await expect(service.findOne(userId, 'other')).rejects.toBeInstanceOf(
        NotFoundException
      )
    })

    it('returns the NFS-e XML and 404s when there is none', async () => {
      prisma.invoice.findFirst.mockResolvedValueOnce({
        ...pendingRow,
        status: 'ISSUED',
        xmlNfse: '<NFSe/>',
      })
      await expect(service.getXml(userId, 'i1')).resolves.toBe('<NFSe/>')
      prisma.invoice.findFirst.mockResolvedValueOnce(pendingRow)
      await expect(service.getXml(userId, 'i1')).rejects.toBeInstanceOf(
        NotFoundException
      )
    })
  })

  describe('cancel', () => {
    const issuedRow = {
      ...pendingRow,
      status: 'ISSUED',
      chaveAcesso: '1'.repeat(50),
      numeroNfse: '4',
      xmlNfse: '<NFSe/>',
    }

    it('sends the cancel event and marks the invoice CANCELLED', async () => {
      prisma.invoice.findFirst.mockResolvedValue(issuedRow)
      gateway.cancel.mockResolvedValue(undefined)
      prisma.invoice.update.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          ...issuedRow,
          ...data,
        })
      )

      const result = await service.cancel(userId, 'i1', 'Erro de digitação')

      const [chave, motivo, dpsCtx, cert] = gateway.cancel.mock.calls[0]
      expect(chave).toBe(issuedRow.chaveAcesso)
      expect(motivo).toBe('Erro de digitação')
      expect(dpsCtx).toMatchObject({
        ambiente: 'homologacao',
        prestador: { cnpj: '12345678000199' },
      })
      expect(cert).toBe(certificate)
      expect(prisma.invoice.update.mock.calls[0][0].data).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'Erro de digitação',
      })
      expect(result.status).toBe('CANCELLED')
    })

    it('throws 409 when the invoice is not ISSUED', async () => {
      prisma.invoice.findFirst.mockResolvedValue(pendingRow)
      await expect(service.cancel(userId, 'i1', 'x')).rejects.toBeInstanceOf(
        ConflictException
      )
      expect(gateway.cancel).not.toHaveBeenCalled()
    })

    it('throws 422 when the API rejects the cancellation and keeps the invoice ISSUED', async () => {
      prisma.invoice.findFirst.mockResolvedValue(issuedRow)
      gateway.cancel.mockRejectedValue(
        new NfseRejectedError('E200', 'Prazo expirado')
      )
      await expect(service.cancel(userId, 'i1', 'x')).rejects.toBeInstanceOf(
        UnprocessableEntityException
      )
      expect(prisma.invoice.update).not.toHaveBeenCalled()
    })

    it('throws 502 when the API is unavailable', async () => {
      prisma.invoice.findFirst.mockResolvedValue(issuedRow)
      gateway.cancel.mockRejectedValue(new NfseUnavailableError())
      await expect(service.cancel(userId, 'i1', 'x')).rejects.toBeInstanceOf(
        BadGatewayException
      )
    })

    it('retries the CANCELLED update once and still returns CANCELLED when the retry succeeds', async () => {
      prisma.invoice.findFirst.mockResolvedValue(issuedRow)
      gateway.cancel.mockResolvedValue(undefined)
      prisma.invoice.update.mockRejectedValueOnce(new Error('connection reset'))
      prisma.invoice.update.mockImplementationOnce(
        async ({ data }: { data: Record<string, unknown> }) => ({
          ...issuedRow,
          ...data,
        })
      )

      const result = await service.cancel(userId, 'i1', 'x')

      expect(result.status).toBe('CANCELLED')
      expect(prisma.invoice.update).toHaveBeenCalledTimes(2)
      expect(gateway.cancel).toHaveBeenCalledTimes(1)
    })

    it('rethrows the original error when the CANCELLED update fails twice, without calling the gateway again', async () => {
      prisma.invoice.findFirst.mockResolvedValue(issuedRow)
      gateway.cancel.mockResolvedValue(undefined)
      const persistError = new Error('db is down')
      prisma.invoice.update.mockRejectedValue(persistError)

      await expect(service.cancel(userId, 'i1', 'x')).rejects.toBe(persistError)
      expect(prisma.invoice.update).toHaveBeenCalledTimes(2)
      expect(gateway.cancel).toHaveBeenCalledTimes(1)
      expect(audit.record).toHaveBeenCalledWith({
        action: 'invoice.cancelled',
        companyId: 'c1',
        entityType: 'invoice',
        entityId: 'i1',
        outcome: 'FAILURE',
        statusCode: 500,
        metadata: {
          chaveAcesso: issuedRow.chaveAcesso,
          motivo: 'x',
          persisted: false,
        },
      })
    })
  })

  describe('getPdf', () => {
    it('proxies the DANFSe from the gateway', async () => {
      prisma.invoice.findFirst.mockResolvedValue({
        ...pendingRow,
        status: 'ISSUED',
        chaveAcesso: '1'.repeat(50),
      })
      gateway.pdf.mockResolvedValue(Buffer.from('%PDF'))
      const pdf = await service.getPdf(userId, 'i1')
      expect(gateway.pdf).toHaveBeenCalledWith('1'.repeat(50), certificate)
      expect(pdf.toString()).toBe('%PDF')
    })

    it('throws 404 when the invoice has no chaveAcesso', async () => {
      prisma.invoice.findFirst.mockResolvedValue(pendingRow)
      await expect(service.getPdf(userId, 'i1')).rejects.toBeInstanceOf(
        NotFoundException
      )
    })

    it('throws 502 when the API is unavailable', async () => {
      prisma.invoice.findFirst.mockResolvedValue({
        ...pendingRow,
        status: 'ISSUED',
        chaveAcesso: '1'.repeat(50),
      })
      gateway.pdf.mockRejectedValue(new NfseUnavailableError())
      await expect(service.getPdf(userId, 'i1')).rejects.toBeInstanceOf(
        BadGatewayException
      )
    })
  })

  describe('audit', () => {
    beforeEach(() => {
      prisma.invoice.aggregate.mockResolvedValue({ _max: { dpsNumero: 3 } })
      prisma.invoice.create.mockResolvedValue(pendingRow)
    })

    it('records invoice.emitted', async () => {
      gateway.emit.mockResolvedValue(emitResult)
      prisma.invoice.update.mockResolvedValue({
        ...pendingRow,
        status: 'ISSUED',
        ...emitResult,
      })

      await service.emit(userId, dto)

      expect(audit.record).toHaveBeenCalledWith({
        action: 'invoice.emitted',
        companyId: 'c1',
        entityType: 'invoice',
        entityId: 'i1',
        statusCode: 201,
        metadata: {
          dpsNumero: 4,
          chaveAcesso: emitResult.chaveAcesso,
          numeroNfse: '4',
          valor: '150.00',
          tomadorDocumento: '12345678909',
          customerId: null,
        },
      })
    })

    it('records invoice.rejected', async () => {
      gateway.emit.mockRejectedValue(
        new NfseRejectedError('E123', 'Tomador inválido')
      )
      prisma.invoice.update.mockResolvedValue({
        ...pendingRow,
        status: 'REJECTED',
      })

      await expect(service.emit(userId, dto)).rejects.toBeInstanceOf(
        UnprocessableEntityException
      )

      expect(audit.record).toHaveBeenCalledWith({
        action: 'invoice.rejected',
        companyId: 'c1',
        entityType: 'invoice',
        entityId: 'i1',
        outcome: 'FAILURE',
        statusCode: 422,
        metadata: { dpsNumero: 4, code: 'E123', reason: 'Tomador inválido' },
      })
    })

    it('records invoice.pending', async () => {
      gateway.emit.mockRejectedValue(new NfseUnavailableError())

      await expect(service.emit(userId, dto)).rejects.toBeInstanceOf(
        BadGatewayException
      )

      expect(audit.record).toHaveBeenCalledWith({
        action: 'invoice.pending',
        companyId: 'c1',
        entityType: 'invoice',
        entityId: 'i1',
        outcome: 'FAILURE',
        statusCode: 502,
        metadata: { dpsNumero: 4 },
      })
    })

    it('records invoice.cancelled', async () => {
      const issuedRow = {
        ...pendingRow,
        status: 'ISSUED',
        chaveAcesso: '1'.repeat(50),
        numeroNfse: '4',
        xmlNfse: '<NFSe/>',
      }
      prisma.invoice.findFirst.mockResolvedValue(issuedRow)
      gateway.cancel.mockResolvedValue(undefined)
      prisma.invoice.update.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) => ({
          ...issuedRow,
          ...data,
        })
      )

      await service.cancel(userId, 'i1', 'Erro de digitação')

      expect(audit.record).toHaveBeenCalledWith({
        action: 'invoice.cancelled',
        companyId: 'c1',
        entityType: 'invoice',
        entityId: 'i1',
        statusCode: 200,
        metadata: {
          chaveAcesso: issuedRow.chaveAcesso,
          motivo: 'Erro de digitação',
        },
      })
    })

    it('records invoice.cancel_rejected', async () => {
      const issuedRow = {
        ...pendingRow,
        status: 'ISSUED',
        chaveAcesso: '1'.repeat(50),
        numeroNfse: '4',
        xmlNfse: '<NFSe/>',
      }
      prisma.invoice.findFirst.mockResolvedValue(issuedRow)
      gateway.cancel.mockRejectedValue(
        new NfseRejectedError('E200', 'Prazo expirado')
      )

      await expect(service.cancel(userId, 'i1', 'x')).rejects.toBeInstanceOf(
        UnprocessableEntityException
      )

      expect(audit.record).toHaveBeenCalledWith({
        action: 'invoice.cancel_rejected',
        companyId: 'c1',
        entityType: 'invoice',
        entityId: 'i1',
        outcome: 'FAILURE',
        statusCode: 422,
        metadata: {
          chaveAcesso: issuedRow.chaveAcesso,
          code: 'E200',
          reason: 'Prazo expirado',
        },
      })
    })
  })
})
