import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import {
  httpsTransport,
  type HttpRequest,
} from '@/modules/nfse/national-nfse.gateway'
import { createTestPfx } from '../../helpers/test-certificate'

const { certPem, keyPem } = createTestPfx()

interface Echo {
  method: string
  path: string
  accept: string | undefined
  contentType: string | undefined
  body: string
}

let server: https.Server
let baseUrl: string
const previousTlsSetting = process.env.NODE_TLS_REJECT_UNAUTHORIZED

beforeAll(async () => {
  // Servidor local com o certificado de teste exigindo mTLS: só aceita cliente que
  // apresente um certificado assinado por esta CA (o próprio certificado autoassinado).
  server = https.createServer(
    {
      cert: certPem,
      key: keyPem,
      ca: certPem,
      requestCert: true,
      rejectUnauthorized: true,
    },
    (req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const echo: Echo = {
          method: req.method ?? '',
          path: req.url ?? '',
          accept: req.headers.accept,
          contentType: req.headers['content-type'],
          body: Buffer.concat(chunks).toString('utf8'),
        }
        res.writeHead(201, { 'content-type': 'application/json' })
        res.end(JSON.stringify(echo))
      })
    }
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `https://127.0.0.1:${(server.address() as AddressInfo).port}`
  // O certificado do servidor é autoassinado: só neste teste o cliente aceita.
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
})

afterAll(() => {
  server.close()
  if (previousTlsSetting === undefined)
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
  else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previousTlsSetting
})

const request = (overrides: Partial<HttpRequest>): HttpRequest => ({
  method: 'GET',
  url: `${baseUrl}/x`,
  accept: 'application/json',
  certPem,
  chainPem: [],
  keyPem,
  ...overrides,
})

describe('httpsTransport', () => {
  it('envia POST com corpo JSON pelo mTLS e devolve status e corpo', async () => {
    const response = await httpsTransport(
      request({ method: 'POST', url: `${baseUrl}/nfse?a=1`, body: '{"k":"v"}' })
    )
    const echo = JSON.parse(response.body.toString('utf8')) as Echo

    expect(response.status).toBe(201)
    expect(echo).toMatchObject({
      method: 'POST',
      path: '/nfse?a=1',
      accept: 'application/json',
      contentType: 'application/json',
      body: '{"k":"v"}',
    })
  })

  it('em GET sem corpo não manda content-type', async () => {
    const response = await httpsTransport(request({ accept: 'application/pdf' }))
    const echo = JSON.parse(response.body.toString('utf8')) as Echo

    expect(echo.method).toBe('GET')
    expect(echo.accept).toBe('application/pdf')
    expect(echo.contentType).toBeUndefined()
    expect(echo.body).toBe('')
  })

  it('certificado de cliente de outra CA é recusado no handshake', async () => {
    const other = createTestPfx({ cn: 'OUTRA EMPRESA' })
    await expect(
      httpsTransport(request({ certPem: other.certPem, keyPem: other.keyPem }))
    ).rejects.toThrow()
  })

  it('rejeita quando não consegue conectar', async () => {
    const closed = https.createServer()
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
    const port = (closed.address() as AddressInfo).port
    await new Promise<void>((resolve) => closed.close(() => resolve()))

    await expect(
      httpsTransport(request({ url: `https://127.0.0.1:${port}/x` }))
    ).rejects.toThrow()
  })
})
