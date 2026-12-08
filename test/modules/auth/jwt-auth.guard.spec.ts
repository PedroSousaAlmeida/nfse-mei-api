import { beforeAll, describe, expect, it } from 'bun:test'
import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import {
  SignJWT,
  generateKeyPair,
  type CryptoKey,
  type JWTPayload,
  type JWTVerifyGetKey,
  errors as joseErrors,
} from 'jose'
import type { Env } from '@/config/env'
import { JwtAuthGuard } from '@/modules/auth/jwt-auth.guard'
import { IS_PUBLIC_KEY } from '@/modules/auth/public.decorator'

const KEYCLOAK_URL = 'http://localhost:8080'
const REALM = 'matheo-dev'
const ISSUER = `${KEYCLOAK_URL}/realms/${REALM}`
const AUDIENCE = 'matheo-api'

let privateKey: CryptoKey
let publicKey: CryptoKey
let otherPrivateKey: CryptoKey

type FakeRequest = {
  headers: { authorization?: string }
  user?: { id: string; roles: string[] }
}

function contextFor(authorization?: string): {
  ctx: ExecutionContext
  request: FakeRequest
} {
  const request: FakeRequest = { headers: authorization ? { authorization } : {} }
  const ctx = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => 'handler',
    getClass: () => 'class',
  } as unknown as ExecutionContext
  return { ctx, request }
}

function buildGuard(
  options: {
    isPublic?: boolean
    jwks?: JWTVerifyGetKey
    url?: string
  } = {}
) {
  const values: Partial<Env> = {
    KEYCLOAK_URL: options.url ?? KEYCLOAK_URL,
    KEYCLOAK_REALM: REALM,
    KEYCLOAK_CLIENT_ID: AUDIENCE,
  }
  const config = {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>
  const reflector = {
    getAllAndOverride: (key: string) =>
      key === IS_PUBLIC_KEY ? (options.isPublic ?? false) : undefined,
  } as unknown as Reflector
  return new JwtAuthGuard(
    config,
    reflector,
    options.jwks ?? (async () => publicKey)
  )
}

async function token(
  overrides: {
    issuer?: string
    audience?: string | string[]
    key?: CryptoKey
    exp?: string
    sub?: string
    claims?: JWTPayload
  } = {}
) {
  return new SignJWT({
    typ: 'Bearer',
    realm_access: { roles: ['default-roles-matheo-dev', 'user'] },
    ...overrides.claims,
  })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(overrides.issuer ?? ISSUER)
    .setAudience(overrides.audience ?? [AUDIENCE, 'account'])
    .setSubject(overrides.sub ?? 'user-123')
    .setIssuedAt()
    .setExpirationTime(overrides.exp ?? '1h')
    .sign(overrides.key ?? privateKey)
}

describe('JwtAuthGuard (Keycloak)', () => {
  beforeAll(async () => {
    ;({ privateKey, publicKey } = await generateKeyPair('RS256'))
    ;({ privateKey: otherPrivateKey } = await generateKeyPair('RS256'))
  })

  it('aceita access token válido e põe sub e roles do realm em request.user', async () => {
    const { ctx, request } = contextFor(`Bearer ${await token()}`)
    await expect(buildGuard().canActivate(ctx)).resolves.toBe(true)
    expect(request.user).toEqual({
      id: 'user-123',
      roles: ['default-roles-matheo-dev', 'user'],
    })
  })

  it('sem realm_access, ou com roles que não são texto, o usuário fica sem roles', async () => {
    const semRoles = contextFor(
      `Bearer ${await token({ claims: { realm_access: undefined } })}`
    )
    await buildGuard().canActivate(semRoles.ctx)
    expect(semRoles.request.user?.roles).toEqual([])

    const invalidas = contextFor(
      `Bearer ${await token({ claims: { realm_access: { roles: ['admin', 7, null] } } })}`
    )
    await buildGuard().canActivate(invalidas.ctx)
    expect(invalidas.request.user?.roles).toEqual(['admin'])
  })

  it('aceita KEYCLOAK_URL com barra no final', async () => {
    const { ctx } = contextFor(`Bearer ${await token()}`)
    await expect(
      buildGuard({ url: `${KEYCLOAK_URL}/` }).canActivate(ctx)
    ).resolves.toBe(true)
  })

  it('recusa requisição sem header Authorization', async () => {
    const { ctx } = contextFor(undefined)
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('recusa token assinado por outra chave', async () => {
    const { ctx } = contextFor(`Bearer ${await token({ key: otherPrivateKey })}`)
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('recusa token expirado', async () => {
    const { ctx } = contextFor(`Bearer ${await token({ exp: '-10s' })}`)
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('recusa token de outro realm', async () => {
    const { ctx } = contextFor(
      `Bearer ${await token({ issuer: `${KEYCLOAK_URL}/realms/outro-cliente` })}`
    )
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('recusa ID token do front (audience matheo-frontend, typ ID)', async () => {
    const { ctx } = contextFor(
      `Bearer ${await token({ audience: 'matheo-frontend', claims: { typ: 'ID' } })}`
    )
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('recusa access token do realm emitido para outro client (audience errada)', async () => {
    const { ctx } = contextFor(`Bearer ${await token({ audience: 'account' })}`)
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('recusa token com a audience certa mas typ diferente de Bearer', async () => {
    const { ctx } = contextFor(
      `Bearer ${await token({ claims: { typ: 'Refresh' } })}`
    )
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('recusa token sem sub', async () => {
    const semSub = await new SignJWT({ typ: 'Bearer' })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setExpirationTime('1h')
      .sign(privateKey)
    const { ctx } = contextFor(`Bearer ${semSub}`)
    await expect(buildGuard().canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })

  it('deixa rotas @Public() passarem sem token', async () => {
    const { ctx } = contextFor(undefined)
    await expect(buildGuard({ isPublic: true }).canActivate(ctx)).resolves.toBe(
      true
    )
  })

  it('responde 503 quando não consegue buscar as chaves (JWKS fora do ar)', async () => {
    const failingJwks: JWTVerifyGetKey = async () => {
      throw new Error('ECONNREFUSED')
    }
    const { ctx } = contextFor(`Bearer ${await token()}`)
    await expect(
      buildGuard({ jwks: failingJwks }).canActivate(ctx)
    ).rejects.toBeInstanceOf(ServiceUnavailableException)
  })

  it('responde 503 (e não 401) quando o JWKS dá timeout ou o Keycloak devolve erro', async () => {
    const indisponiveis: Error[] = [
      new joseErrors.JWKSTimeout(),
      new joseErrors.JOSEError(
        'Expected 200 OK from the JSON Web Key Set HTTP response'
      ),
      new joseErrors.JWKSInvalid(),
    ]
    for (const erro of indisponiveis) {
      const jwks: JWTVerifyGetKey = async () => {
        throw erro
      }
      const { ctx } = contextFor(`Bearer ${await token()}`)
      await expect(buildGuard({ jwks }).canActivate(ctx)).rejects.toBeInstanceOf(
        ServiceUnavailableException
      )
    }
  })

  it('chave que não existe no JWKS continua 401', async () => {
    const jwks: JWTVerifyGetKey = async () => {
      throw new joseErrors.JWKSNoMatchingKey()
    }
    const { ctx } = contextFor(`Bearer ${await token()}`)
    await expect(buildGuard({ jwks }).canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException
    )
  })
})
