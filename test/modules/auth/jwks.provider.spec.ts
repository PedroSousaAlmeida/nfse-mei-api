import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FactoryProvider } from '@nestjs/common'
import type { ConfigService } from '@nestjs/config'
import type { JWTVerifyGetKey } from 'jose'
import type { Env } from '@/config/env'
import { jwksProvider } from '@/modules/auth/jwks.provider'

let server: Server
let baseUrl: string
const hits: string[] = []

beforeAll(async () => {
  // JWKS vazio: o jose busca as chaves e falha por não achar a chave, mas o caminho fica registrado.
  server = createServer((req, res) => {
    hits.push(req.url ?? '')
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ keys: [] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => {
  server.close()
})

function build(values: Partial<Env>): JWTVerifyGetKey {
  const config = {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>
  const factory = (jwksProvider as FactoryProvider<JWTVerifyGetKey>)
    .useFactory as (c: ConfigService<Env, true>) => JWTVerifyGetKey
  return factory(config)
}

async function fetchKeys(getKey: JWTVerifyGetKey): Promise<void> {
  try {
    await getKey({ alg: 'RS256', kid: 'k1' }, { payload: '', signature: '' })
  } catch {
    // esperado: o JWKS de teste não tem a chave
  }
}

describe('jwksProvider (Keycloak)', () => {
  it('sem KEYCLOAK_JWKS_URL busca as chaves no endpoint de certs do realm', async () => {
    hits.length = 0
    await fetchKeys(
      build({ KEYCLOAK_URL: baseUrl, KEYCLOAK_REALM: 'matheo-dev' })
    )
    expect(hits).toEqual(['/realms/matheo-dev/protocol/openid-connect/certs'])
  })

  it('com KEYCLOAK_JWKS_URL usa a URL informada (rede interna do container)', async () => {
    hits.length = 0
    await fetchKeys(
      build({
        KEYCLOAK_URL: 'http://nao-usado.invalid',
        KEYCLOAK_REALM: 'matheo-dev',
        KEYCLOAK_JWKS_URL: `${baseUrl}/interno/certs`,
      })
    )
    expect(hits).toEqual(['/interno/certs'])
  })
})
