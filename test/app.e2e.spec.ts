import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ThrottlerStorage } from '@nestjs/throttler'
import { SignJWT, generateKeyPair, type CryptoKey } from 'jose'
import request from 'supertest'
import { configureApp } from '@/app.setup'
import { JWKS } from '@/modules/auth/jwks.provider'
import { DAS_CLOCK } from '@/modules/das/das.service'
import { LOOKUP_FETCH, type FetchFn } from '@/modules/lookup/brasil-api.client'
import { PrismaService } from '@/prisma/prisma.service'
import { ResettableThrottlerStorage } from './helpers/resettable-throttler-storage'
import { createTestPfx } from './helpers/test-certificate'

const E2E_DB = process.env.E2E_DATABASE_URL

// BrasilAPI falsa: nada sai para a rede no e2e.
const lookupCalls: string[] = []
const fakeBrasilApi: FetchFn = async (url) => {
  lookupCalls.push(url)
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  if (url.endsWith('/cnpj/v1/11222333000181')) {
    return reply({
      cnpj: '11222333000181',
      razao_social: 'E2E MEI 12345678909',
      descricao_situacao_cadastral: 'ATIVA',
      opcao_pelo_mei: true,
      codigo_municipio_ibge: 3550308,
      municipio: 'SAO PAULO',
      uf: 'SP',
      ddd_telefone_1: '11987654321',
      email: 'E2E@MEI.COM',
    })
  }
  if (url.endsWith('/cnpj/v1/11444777000161'))
    return reply({ message: 'erro' }, 503)
  if (url.endsWith('/cep/v2/01310100')) {
    return reply({
      cep: '01310100',
      state: 'SP',
      city: 'São Paulo',
      neighborhood: 'Bela Vista',
      street: 'Avenida Paulista',
      ibge: { city: '3550308', state: '35' },
    })
  }
  const feriado = url.match(/\/feriados\/v1\/(\d{4})$/)
  if (feriado) {
    // Todo ano tem o 20/11 (Consciência Negra) como feriado nacional.
    return reply([
      {
        date: `${feriado[1]}-11-20`,
        name: 'Dia da consciência negra',
        type: 'national',
      },
    ])
  }
  if (url.endsWith('/ibge/municipios/v1/SP')) {
    return reply([{ nome: 'SAO PAULO', codigo_ibge: '3550308' }])
  }
  return reply({ message: 'not found' }, 404)
}
const KEYCLOAK_URL = 'http://localhost:8080'
const KEYCLOAK_REALM = 'matheo-dev'
const KEYCLOAK_CLIENT_ID = 'matheo-api'

describe.skipIf(!E2E_DB)('API e2e (fake gateway, real Postgres)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let privateKey: CryptoKey
  let publicKey: CryptoKey
  let companyId: string | undefined
  const throttlerStorage = new ResettableThrottlerStorage()
  const cnpj = '11222333000181'
  // CNPJ alfanumérico (IN RFB 2.229/2024) da empresa do cenário próprio
  const cnpjAlfa = 'AB1CD234EF5610'
  // Empresa do cenário dos códigos de tributação e NBS
  const cnpjNbs = '11222333000262'

  const tokenFor = (sub: string) =>
    new SignJWT({ typ: 'Bearer', realm_access: { roles: ['user'] } })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(`${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}`)
      .setAudience([KEYCLOAK_CLIENT_ID, 'account'])
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey)

  beforeAll(async () => {
    process.env.DATABASE_URL = E2E_DB
    process.env.KEYCLOAK_URL = KEYCLOAK_URL
    process.env.KEYCLOAK_REALM = KEYCLOAK_REALM
    process.env.KEYCLOAK_CLIENT_ID = KEYCLOAK_CLIENT_ID
    process.env.CERT_ENCRYPTION_KEY =
      process.env.CERT_ENCRYPTION_KEY ?? 'ab'.repeat(32)
    process.env.NFSE_ENV = 'fake'
    ;({ privateKey, publicKey } = await generateKeyPair('RS256'))

    // Imported lazily: loading AppModule evaluates ConfigModule.forRoot({ validate }) immediately,
    // which must only happen after the env above is set (and never when the suite is skipped).
    const { AppModule } = await import('@/app.module')
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue(throttlerStorage)
      .overrideProvider(JWKS)
      .useValue(async () => publicKey)
      .overrideProvider(LOOKUP_FETCH)
      .useValue(fakeBrasilApi)
      // Relógio fixo do lembrete do DAS: 18/11/2026 → DAS de outubro vence 23/11 (20/11 é feriado).
      .overrideProvider(DAS_CLOCK)
      .useValue(() => new Date('2026-11-18T15:00:00Z'))
      .compile()
    app = moduleRef.createNestApplication()
    configureApp(app)
    await app.init()
    prisma = app.get(PrismaService)

    // A previous run may have left rows behind (e.g. a crash before afterAll ran).
    await cleanupCompanyRows()
  })

  // Cada teste começa com o limite de requisições zerado (ver o helper).
  beforeEach(() => throttlerStorage.reset())

  afterAll(async () => {
    await cleanupCompanyRows()
    await app.close()
  })

  async function cleanupCompanyRows() {
    for (const doc of [cnpj, cnpjAlfa, cnpjNbs]) {
      const stale = await prisma.company.findUnique({ where: { cnpj: doc } })
      const id = (doc === cnpj ? companyId : undefined) ?? stale?.id
      if (id) await prisma.auditLog.deleteMany({ where: { companyId: id } })
      await prisma.invoice.deleteMany({ where: { company: { cnpj: doc } } })
      await prisma.customer.deleteMany({ where: { company: { cnpj: doc } } })
      await prisma.company.deleteMany({ where: { cnpj: doc } })
    }
  }

  it('GET /api/v0/health returns ok without a token', async () => {
    const res = await request(app.getHttpServer()).get('/api/v0/health')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      status: 'ok',
      apiVersion: 'v0',
      stage: 'alpha',
      checks: { database: { status: 'ok' } },
    })
    expect(res.body.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(res.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]{1,128}$/)
  })

  it('serves the OpenAPI document publicly and answers CORS preflight for the configured origin', async () => {
    const docs = await request(app.getHttpServer()).get('/api/v0/docs-json')
    expect(docs.status).toBe(200)
    expect(docs.body.openapi).toMatch(/^3\./)
    expect(Object.keys(docs.body.paths)).toEqual(
      expect.arrayContaining([
        '/api/v0/invoices',
        '/api/v0/companies/me',
        '/api/v0/customers',
        '/api/v0/alerts',
        '/api/v0/audit-logs',
      ])
    )
    expect(docs.body.components.securitySchemes.keycloak.scheme).toBe('bearer')

    const preflight = await request(app.getHttpServer())
      .options('/api/v0/invoices')
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type')
    expect(preflight.status).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe(
      'http://localhost:5173'
    )
    const cors = await request(app.getHttpServer())
      .get('/api/v0/health')
      .set('Origin', 'http://localhost:5173')
    expect(cors.headers['access-control-allow-origin']).toBe(
      'http://localhost:5173'
    )
    expect(cors.headers['access-control-expose-headers']).toContain(
      'x-request-id'
    )
  })

  it('rejects requests without a token', async () => {
    const res = await request(app.getHttpServer()).get('/api/v0/companies/me')
    expect(res.status).toBe(401)
    expect(res.body).toEqual({
      statusCode: 401,
      message: 'Missing bearer token',
      requestId: expect.any(String),
    })
    expect(res.headers['x-request-id']).toBe(res.body.requestId)

    const alertsRes = await request(app.getHttpServer()).get('/api/v0/alerts')
    expect(alertsRes.status).toBe(401)
  })

  it('consulta CNPJ, CEP e municípios na BrasilAPI para preencher o onboarding', async () => {
    // Usuário recém-cadastrado, ainda sem empresa: a consulta é liberada.
    const auth = {
      Authorization: `Bearer ${await tokenFor(`e2e-lookup-${Date.now()}`)}`,
    }
    const server = app.getHttpServer()

    const semToken = await request(server).get(
      '/api/v0/lookup/cnpj?cnpj=11222333000181'
    )
    expect(semToken.status).toBe(401)

    const cnpj = await request(server)
      .get('/api/v0/lookup/cnpj')
      .query({ cnpj: '11.222.333/0001-81' })
      .set(auth)
    expect(cnpj.status).toBe(200)
    expect(cnpj.body).toMatchObject({
      cnpj: '11222333000181',
      razaoSocial: 'E2E MEI 12345678909',
      codigoMunicipio: '3550308',
      email: 'e2e@mei.com',
      telefone: '11987654321',
      mei: { optante: true },
      alertas: [],
    })

    lookupCalls.length = 0
    const invalido = await request(server)
      .get('/api/v0/lookup/cnpj?cnpj=12345678000199')
      .set(auth)
    expect(invalido.status).toBe(400)
    expect(lookupCalls).toEqual([])

    // Máscara é aceita; letras misturadas não são "limpas" em silêncio.
    for (const sujo of ['abc11222333000181xyz', '11222333000181!']) {
      const r = await request(server)
        .get('/api/v0/lookup/cnpj')
        .query({ cnpj: sujo })
        .set(auth)
      expect(r.status).toBe(400)
    }
    const cepSujo = await request(server)
      .get('/api/v0/lookup/cep?cep=cep:01310100')
      .set(auth)
    expect(cepSujo.status).toBe(400)
    expect(lookupCalls).toEqual([])

    const desconhecido = await request(server)
      .get('/api/v0/lookup/cnpj?cnpj=11444777000242')
      .set(auth)
    expect(desconhecido.status).toBe(404)

    const fora = await request(server)
      .get('/api/v0/lookup/cnpj?cnpj=11444777000161')
      .set(auth)
    expect(fora.status).toBe(503)
    expect(fora.body.requestId).toBeString()

    const cep = await request(server)
      .get('/api/v0/lookup/cep?cep=01310-100')
      .set(auth)
    expect(cep.status).toBe(200)
    expect(cep.body).toMatchObject({ uf: 'SP', codigoMunicipio: '3550308' })

    const municipios = await request(server)
      .get('/api/v0/lookup/municipios?uf=sp')
      .set(auth)
    expect(municipios.status).toBe(200)
    expect(municipios.body).toEqual({
      uf: 'SP',
      municipios: [{ codigo: '3550308', nome: 'SAO PAULO' }],
    })

    const feriados = await request(server)
      .get('/api/v0/lookup/feriados?ano=2026')
      .set(auth)
    expect(feriados.status).toBe(200)
    expect(feriados.body).toEqual({
      ano: 2026,
      feriados: [
        {
          data: '2026-11-20',
          nome: 'Dia da consciência negra',
          tipo: 'national',
        },
      ],
    })
    for (const ano of ['abc', '2026.0', '0x7ea', '2.026e3', '', '1899', '2200']) {
      const anoInvalido = await request(server)
        .get('/api/v0/lookup/feriados')
        .query({ ano })
        .set(auth)
      expect(anoInvalido.status).toBe(400)
    }

    const ufInvalida = await request(server)
      .get('/api/v0/lookup/municipios?uf=XX')
      .set(auth)
    expect(ufInvalida.status).toBe(400)
  })

  it('CNPJ alfanumérico: empresa, cliente, busca, emissão e consulta, guardados em maiúsculas', async () => {
    const auth = {
      Authorization: `Bearer ${await tokenFor(`e2e-alfa-${Date.now()}`)}`,
    }
    const server = app.getHttpServer()

    const dvErrado = await request(server)
      .post('/api/v0/companies')
      .set(auth)
      .send({
        cnpj: 'AB1CD234EF5611',
        razaoSocial: 'Alfa MEI',
        codigoMunicipio: '3550308',
      })
    expect(dvErrado.status).toBe(400)

    const empresa = await request(server)
      .post('/api/v0/companies')
      .set(auth)
      .send({
        cnpj: ' ab1cd234ef5610 ',
        razaoSocial: 'Alfa MEI',
        codigoMunicipio: '3550308',
      })
    expect(empresa.status).toBe(201)
    expect(empresa.body.cnpj).toBe(cnpjAlfa)

    const { pfx, password } = createTestPfx()
    const cert = await request(server)
      .put('/api/v0/companies/me/certificate')
      .set(auth)
      .field('password', password)
      .attach('file', pfx, 'cert.pfx')
    expect(cert.status).toBe(200)

    const cliente = await request(server)
      .post('/api/v0/customers')
      .set(auth)
      .send({ documento: '9z8y7x6w5v4348', nome: 'Cliente Alfa' })
    expect(cliente.status).toBe(201)
    expect(cliente.body.documento).toBe('9Z8Y7X6W5V4348')

    // PATCH também normaliza para maiúsculas.
    const outro = await request(server)
      .post('/api/v0/customers')
      .set(auth)
      .send({ documento: '12345678909', nome: 'Cliente CPF' })
    const patch = await request(server)
      .patch(`/api/v0/customers/${outro.body.id}`)
      .set(auth)
      .send({ documento: 'zc123456789006' })
    expect(patch.status).toBe(200)
    expect(patch.body.documento).toBe('ZC123456789006')

    // Busca só com espaços não vira "lista tudo".
    const soEspacos = await request(server)
      .get('/api/v0/customers')
      .query({ search: '   ' })
      .set(auth)
    expect(soEspacos.status).toBe(200)
    expect(soEspacos.body.total).toBe(2)

    const duplicado = await request(server)
      .post('/api/v0/customers')
      .set(auth)
      .send({ documento: '9Z8Y7X6W5V4348', nome: 'De novo' })
    expect(duplicado.status).toBe(409)

    const busca = await request(server)
      .get('/api/v0/customers?search=9z8y')
      .set(auth)
    expect(busca.status).toBe(200)
    expect(busca.body.total).toBe(1)

    const nota = await request(server).post('/api/v0/invoices').set(auth).send({
      tomadorDocumento: '9z8y7x6w5v4348',
      tomadorNome: 'Cliente Alfa',
      descricao: 'Serviço para CNPJ alfanumérico',
      valor: 10,
      codigoTributacao: '01.01.01',
    })
    expect(nota.status).toBe(201)
    expect(nota.body).toMatchObject({
      status: 'ISSUED',
      tomadorDocumento: '9Z8Y7X6W5V4348',
    })

    expect(nota.body.chaveAcesso).toMatch(/^[0-9A-Z]{50}$/)
    expect(nota.body.chaveAcesso).toContain(cnpjAlfa)

    const xml = await request(server)
      .get(`/api/v0/invoices/${nota.body.id}/xml`)
      .set(auth)
    expect(xml.status).toBe(200)
    expect(xml.text).toContain(`<CNPJ>${cnpjAlfa}</CNPJ>`)
    expect(xml.text).toContain('<CNPJ>9Z8Y7X6W5V4348</CNPJ>')

    const pdf = await request(server)
      .get(`/api/v0/invoices/${nota.body.id}/pdf`)
      .set(auth)
    expect(pdf.status).toBe(200)

    // customerId + tomadorDocumento só com espaços continua sendo conflito (400).
    const conflito = await request(server)
      .post('/api/v0/invoices')
      .set(auth)
      .send({
        customerId: cliente.body.id,
        tomadorDocumento: '   ',
        descricao: 'Conflito',
        valor: 10,
        codigoTributacao: '01.01.01',
      })
    expect(conflito.status).toBe(400)

    const notas = await request(server)
      .get('/api/v0/invoices?search=9z8y7x')
      .set(auth)
    expect(notas.body.total).toBe(1)

    const cancelada = await request(server)
      .post(`/api/v0/invoices/${nota.body.id}/cancel`)
      .set(auth)
      .send({ motivo: 'Erro de digitação no valor da nota' })
    expect(cancelada.status).toBe(200)
    expect(cancelada.body.status).toBe('CANCELLED')

    const lookup = await request(server)
      .get('/api/v0/lookup/cnpj')
      .query({ cnpj: '12.abc.345/01de-35' })
      .set(auth)
    // Formato válido: a BrasilAPI (falsa) não conhece → 404, e não 400.
    expect(lookup.status).toBe(404)
    expect(lookupCalls.at(-1)).toEndWith('/cnpj/v1/12ABC34501DE35')
  })

  it('tabelas oficiais: busca de códigos e NBS, sugestões e NBS na emissão', async () => {
    const auth = {
      Authorization: `Bearer ${await tokenFor(`e2e-nbs-${Date.now()}`)}`,
    }
    const server = app.getHttpServer()

    // Liberado antes de cadastrar a empresa (só lê dado público).
    const servicos = await request(server)
      .get('/api/v0/tax-codes/services')
      .query({ search: 'desenvolvimento de sistemas' })
      .set(auth)
    expect(servicos.status).toBe(200)
    expect(servicos.body[0]).toMatchObject({
      codigo: '01.01.01',
      grupo: 'Serviços de Informática e congêneres.',
    })

    const porCodigo = await request(server)
      .get('/api/v0/tax-codes/services?search=17.01&limit=1')
      .set(auth)
    expect(porCodigo.body).toHaveLength(1)
    expect(porCodigo.body[0].codigo).toStartWith('17.01')

    const limiteRuim = await request(server)
      .get('/api/v0/tax-codes/services?limit=500')
      .set(auth)
    expect(limiteRuim.status).toBe(400)

    const detalhe = await request(server)
      .get('/api/v0/tax-codes/services/01.01.01')
      .set(auth)
    expect(detalhe.status).toBe(200)
    expect(detalhe.body.nbsSugeridas.length).toBeGreaterThan(0)
    const nbs = detalhe.body.nbsSugeridas[0].codigo as string
    expect(nbs).toMatch(/^\d\.\d{4}\.\d{2}\.\d{2}$/)

    const inexistente = await request(server)
      .get('/api/v0/tax-codes/services/01.01.99')
      .set(auth)
    expect(inexistente.status).toBe(404)
    expect(inexistente.body.details).toEqual({ code: 'TAX_CODE_NOT_FOUND' })

    const buscaNbs = await request(server)
      .get('/api/v0/tax-codes/nbs')
      .query({ search: nbs })
      .set(auth)
    expect(buscaNbs.status).toBe(200)
    expect(buscaNbs.body[0].codigo).toBe(nbs)

    const empresa = await request(server)
      .post('/api/v0/companies')
      .set(auth)
      .send({ cnpj: cnpjNbs, razaoSocial: 'NBS MEI', codigoMunicipio: '3550308' })
    expect(empresa.status).toBe(201)
    const { pfx, password } = createTestPfx()
    await request(server)
      .put('/api/v0/companies/me/certificate')
      .set(auth)
      .field('password', password)
      .attach('file', pfx, 'cert.pfx')

    const base = {
      tomadorDocumento: '12345678909',
      tomadorNome: 'Cliente',
      descricao: 'Desenvolvimento de sistema',
      valor: 10,
      codigoTributacao: '01.01.01',
    }

    const codigoForaDaLista = await request(server)
      .post('/api/v0/invoices')
      .set(auth)
      .send({ ...base, codigoTributacao: '01.01.99' })
    expect(codigoForaDaLista.status).toBe(422)
    expect(codigoForaDaLista.body.details).toEqual({
      code: 'TAX_CODE_NOT_FOUND',
    })

    const nbsForaDaLista = await request(server)
      .post('/api/v0/invoices')
      .set(auth)
      .send({ ...base, codigoNbs: '1.9999.99.99' })
    expect(nbsForaDaLista.status).toBe(422)
    expect(nbsForaDaLista.body.details).toEqual({ code: 'NBS_CODE_NOT_FOUND' })

    const nbsMalFormada = await request(server)
      .post('/api/v0/invoices')
      .set(auth)
      .send({ ...base, codigoNbs: '1.1502' })
    expect(nbsMalFormada.status).toBe(400)

    // Sem máscara também vale; a nota guarda com a máscara oficial.
    const nota = await request(server)
      .post('/api/v0/invoices')
      .set(auth)
      .send({ ...base, codigoNbs: nbs.replace(/\D/g, '') })
    expect(nota.status).toBe(201)
    expect(nota.body).toMatchObject({ status: 'ISSUED', codigoNbs: nbs })

    const xml = await request(server)
      .get(`/api/v0/invoices/${nota.body.id}/xml`)
      .set(auth)
    expect(xml.text).toContain(
      `<cTribNac>010101</cTribNac><cNBS>${nbs.replace(/\D/g, '')}</cNBS><xDescServ>`
    )

    const semNbs = await request(server)
      .post('/api/v0/invoices')
      .set(auth)
      .send(base)
    expect(semNbs.status).toBe(201)
    expect(semNbs.body.codigoNbs).toBeNull()
  })

  it('happy path: create company → upload certificate → emit → list → xml → cancel', async () => {
    const userId = `e2e-${Date.now()}`
    const auth = { Authorization: `Bearer ${await tokenFor(userId)}` }
    const server = app.getHttpServer()

    const invalidCnpj = await request(server)
      .post('/api/v0/companies')
      .set(auth)
      .send({
        cnpj: '12345678000199',
        razaoSocial: 'E2E LTDA',
        codigoMunicipio: '3550308',
      })
    expect(invalidCnpj.status).toBe(400)
    expect(invalidCnpj.body.details).toContain('cnpj must be a valid CNPJ')

    const created = await request(server)
      .post('/api/v0/companies')
      .set(auth)
      .send({ cnpj, razaoSocial: 'E2E LTDA', codigoMunicipio: '3550308' })
    expect(created.status).toBe(201)
    expect(created.body.hasCertificate).toBe(false)
    expect(created.body.plan).toBe('TRIAL')
    expect(new Date(created.body.trialEndsAt).getTime()).toBeGreaterThan(
      Date.now() + 29 * 86400000
    )
    companyId = created.body.id

    const noCert = await request(server).post('/api/v0/invoices').set(auth).send({
      tomadorDocumento: '12345678909',
      tomadorNome: 'Cliente',
      descricao: 'Serviço',
      valor: 100,
      codigoTributacao: '01.01.01',
    })
    expect(noCert.status).toBe(422)
    // Código estável: o front distingue certificado de rejeição do fisco.
    expect(noCert.body).toMatchObject({
      message: 'Company has no certificate',
      details: { code: 'CERTIFICATE_MISSING' },
    })
    expect(noCert.body.details.reason).toBeUndefined()

    const { pfx, password } = createTestPfx()
    const uploaded = await request(server)
      .put('/api/v0/companies/me/certificate')
      .set(auth)
      .field('password', password)
      .attach('file', pfx, 'cert.pfx')
    expect(uploaded.status).toBe(200)
    expect(uploaded.body.hasCertificate).toBe(true)
    expect(uploaded.body).not.toHaveProperty('certificatePfx')

    const customer = await request(server)
      .post('/api/v0/customers')
      .set(auth)
      .send({
        documento: '11444777000161',
        nome: 'Empresa Cliente',
        email: 'fin@cliente.com',
      })
    expect(customer.status).toBe(201)
    expect(customer.body).not.toHaveProperty('companyId')
    const customerId = customer.body.id

    const searched = await request(server)
      .get('/api/v0/customers?search=empresa')
      .set(auth)
    expect(searched.status).toBe(200)
    expect(searched.body.total).toBe(1)

    // PATCH de cliente: null limpa email/telefone; null em documento/nome é 400 (e não 500).
    const customerPhone = await request(server)
      .patch(`/api/v0/customers/${customerId}`)
      .set(auth)
      .send({ telefone: '11988887777' })
    expect(customerPhone.status).toBe(200)
    expect(customerPhone.body).toMatchObject({
      email: 'fin@cliente.com',
      telefone: '11988887777',
    })
    const customerCleared = await request(server)
      .patch(`/api/v0/customers/${customerId}`)
      .set(auth)
      .send({ email: null, telefone: null })
    expect(customerCleared.status).toBe(200)
    expect(customerCleared.body).toMatchObject({
      email: null,
      telefone: null,
      nome: 'Empresa Cliente',
    })
    for (const field of ['documento', 'nome']) {
      const nulled = await request(server)
        .patch(`/api/v0/customers/${customerId}`)
        .set(auth)
        .send({ [field]: null })
      expect(nulled.status).toBe(400)
    }

    const byCustomer = await request(server)
      .post('/api/v0/invoices')
      .set(auth)
      .send({
        customerId,
        descricao: 'Serviço para cliente salvo',
        valor: 50,
        codigoTributacao: '01.01.01',
      })
    expect(byCustomer.status).toBe(201)
    expect(byCustomer.body).toMatchObject({
      status: 'ISSUED',
      customerId,
      tomadorDocumento: '11444777000161',
      tomadorNome: 'Empresa Cliente',
      dpsNumero: 1,
    })

    const emitted = await request(server)
      .post('/api/v0/invoices')
      .set(auth)
      .send({
        tomadorDocumento: '12345678909',
        tomadorNome: 'Cliente',
        descricao: 'Serviço',
        valor: 100,
        codigoTributacao: '01.01.01',
      })
    expect(emitted.status).toBe(201)
    expect(emitted.body.status).toBe('ISSUED')
    expect(emitted.body.dpsNumero).toBe(2)
    expect(emitted.body.chaveAcesso).toMatch(/^\d{50}$/)
    const id = emitted.body.id

    const list = await request(server)
      .get('/api/v0/invoices?status=ISSUED')
      .set(auth)
    expect(list.status).toBe(200)
    expect(list.body.total).toBe(2)
    expect(list.body.data[0].id).toBe(id)

    const summary = await request(server)
      .get('/api/v0/invoices/summary')
      .set(auth)
    expect(summary.status).toBe(200)
    expect(summary.body.byStatus.ISSUED).toBe(2)
    expect(summary.body.month.count).toBe(2)
    expect(summary.body.month.total).toBe('150.00')
    expect(summary.body.year.total).toBe('150.00')
    expect(summary.body.annualLimit).toBe('81000.00')
    expect(typeof summary.body.annualUsagePct).toBe('number')

    const byName = await request(server)
      .get('/api/v0/invoices?search=Empresa%20Cliente')
      .set(auth)
    expect(byName.status).toBe(200)
    expect(byName.body.total).toBe(1)
    expect(byName.body.data[0].tomadorNome).toBe('Empresa Cliente')
    const none = await request(server)
      .get(
        `/api/v0/invoices?from=${encodeURIComponent(new Date(Date.now() + 86400000).toISOString())}`
      )
      .set(auth)
    expect(none.body.total).toBe(0)

    const alertsHealthy = await request(server).get('/api/v0/alerts').set(auth)
    expect(alertsHealthy.status).toBe(200)
    // Empresa saudável: o único alerta é o lembrete do DAS (relógio fixo em 18/11/2026).
    expect(alertsHealthy.body.alerts).toEqual([
      {
        code: 'DAS_DUE_SOON',
        severity: 'warning',
        message:
          'O DAS de outubro/2026 vence em 23/11/2026 (em 5 dias). Pague pelo PGMEI ou pelo app MEI.',
        data: {
          competencia: '2026-10',
          vencimento: '2026-11-23',
          diasRestantes: 5,
          feriadosConsiderados: true,
        },
      },
    ])

    const xml = await request(server).get(`/api/v0/invoices/${id}/xml`).set(auth)
    expect(xml.status).toBe(200)
    expect(xml.headers['content-type']).toContain('application/xml')
    expect(xml.text).toContain('<NFSe')

    const pdf = await request(server)
      .get(`/api/v0/invoices/${id}/pdf`)
      .set(auth)
      .buffer()
      .parse((res, cb) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => cb(null, Buffer.concat(chunks)))
      })
    expect(pdf.status).toBe(200)
    expect(pdf.headers['content-type']).toContain('application/pdf')

    const cancelled = await request(server)
      .post(`/api/v0/invoices/${id}/cancel`)
      .set(auth)
      .send({ motivo: 'Erro de digitação no valor' })
    expect(cancelled.status).toBe(200)
    expect(cancelled.body.status).toBe('CANCELLED')

    const other = await request(server)
      .get(`/api/v0/invoices/${id}`)
      .set({ Authorization: `Bearer ${await tokenFor('someone-else')}` })
    expect(other.status).toBe(404)

    await prisma.company.update({
      where: { cnpj },
      data: { trialEndsAt: new Date(Date.now() - 1000) },
    })
    const expired = await request(server)
      .post('/api/v0/invoices')
      .set(auth)
      .send({
        tomadorDocumento: '12345678909',
        tomadorNome: 'Cliente',
        descricao: 'Serviço',
        valor: 100,
        codigoTributacao: '01.01.01',
      })
    expect(expired.status).toBe(402)
    expect(expired.body.statusCode).toBe(402)
    expect(expired.body.message).toBe('Trial expired')
    expect(typeof expired.body.details.trialEndsAt).toBe('string')
    expect(new Date(expired.body.details.trialEndsAt).getTime()).not.toBeNaN()

    const blockedCustomer = await request(server)
      .post('/api/v0/customers')
      .set(auth)
      .send({ documento: '11444777000161', nome: 'Outro Cliente' })
    expect(blockedCustomer.status).toBe(402)

    const listAfterExpiry = await request(server)
      .get('/api/v0/invoices')
      .set(auth)
    expect(listAfterExpiry.status).toBe(200)

    const updateAfterExpiry = await request(server)
      .patch('/api/v0/companies/me')
      .set(auth)
      .send({ telefone: '11999998888' })
    expect(updateAfterExpiry.status).toBe(200)

    // Consultas públicas continuam liberadas com trial vencido.
    const lookupAfterExpiry = await request(server)
      .get('/api/v0/lookup/municipios?uf=SP')
      .set(auth)
    expect(lookupAfterExpiry.status).toBe(200)

    // PATCH com null limpa os campos opcionais; nos obrigatórios, null é 400 (e não 500).
    const filled = await request(server)
      .patch('/api/v0/companies/me')
      .set(auth)
      .send({ email: 'mei@exemplo.com', inscricaoMunicipal: '999' })
    expect(filled.status).toBe(200)
    expect(filled.body).toMatchObject({
      email: 'mei@exemplo.com',
      inscricaoMunicipal: '999',
      telefone: '11999998888',
    })
    const cleared = await request(server)
      .patch('/api/v0/companies/me')
      .set(auth)
      .send({ email: null, inscricaoMunicipal: null, telefone: null })
    expect(cleared.status).toBe(200)
    expect(cleared.body).toMatchObject({
      email: null,
      inscricaoMunicipal: null,
      telefone: null,
      razaoSocial: 'E2E LTDA',
    })
    for (const field of ['razaoSocial', 'codigoMunicipio']) {
      const nulled = await request(server)
        .patch('/api/v0/companies/me')
        .set(auth)
        .send({ [field]: null })
      expect(nulled.status).toBe(400)
    }

    const alertsExpired = await request(server).get('/api/v0/alerts').set(auth)
    expect(alertsExpired.status).toBe(200)
    expect(alertsExpired.body.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'TRIAL_EXPIRED', severity: 'critical' }),
      ])
    )

    const cancelAlreadyCancelled = await request(server)
      .post(`/api/v0/invoices/${id}/cancel`)
      .set(auth)
      .send({ motivo: 'Já cancelada, tentando de novo' })
    expect(cancelAlreadyCancelled.status).toBe(409)

    const auditLogs = await request(server)
      .get('/api/v0/audit-logs?action=trial.blocked')
      .set(auth)
    expect(auditLogs.status).toBe(200)
    expect(auditLogs.body.total).toBeGreaterThanOrEqual(2)

    const allAuditLogs = await request(server)
      .get('/api/v0/audit-logs?limit=100')
      .set(auth)
    expect(allAuditLogs.status).toBe(200)
    const actions = allAuditLogs.body.data.map(
      (row: { action: string }) => row.action
    )
    expect(actions).toEqual(
      expect.arrayContaining([
        'company.created',
        'certificate.uploaded',
        'invoice.emitted',
        'invoice.cancelled',
        'customer.created',
      ])
    )
  })
})
