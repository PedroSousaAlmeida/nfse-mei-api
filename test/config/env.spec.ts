import { describe, expect, it } from 'bun:test'
import { validateEnv } from '@/config/env'

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  KEYCLOAK_URL: 'http://localhost:8080',
  KEYCLOAK_REALM: 'matheo-dev',
  KEYCLOAK_CLIENT_ID: 'matheo-api',
  CERT_ENCRYPTION_KEY: 'a'.repeat(64),
  NFSE_ENV: 'fake',
}

describe('validateEnv', () => {
  it('accepts a valid fake-env config and applies defaults', () => {
    const env = validateEnv(valid)
    expect(env.PORT).toBe(3000)
    expect(env.NFSE_ENV).toBe('fake')
  })

  it('rejects a CERT_ENCRYPTION_KEY that is not 32 bytes hex', () => {
    expect(() => validateEnv({ ...valid, CERT_ENCRYPTION_KEY: 'abc' })).toThrow(
      /CERT_ENCRYPTION_KEY/
    )
  })

  it('requires NFSE_SEFIN_URL and NFSE_ADN_URL when NFSE_ENV is not fake', () => {
    expect(() =>
      validateEnv({ ...valid, NFSE_ENV: 'producao-restrita' })
    ).toThrow(/NFSE_SEFIN_URL/)
  })

  it('parses CORS_ORIGINS as a trimmed list with a localhost default', () => {
    expect(validateEnv(valid).CORS_ORIGINS).toEqual(['http://localhost:5173'])
    expect(
      validateEnv({
        ...valid,
        CORS_ORIGINS: ' https://app.matheo.com.br, http://localhost:3000 ,',
      }).CORS_ORIGINS
    ).toEqual(['https://app.matheo.com.br', 'http://localhost:3000'])
  })

  it('rejects an unknown NFSE_ENV', () => {
    expect(() => validateEnv({ ...valid, NFSE_ENV: 'staging' })).toThrow(
      /NFSE_ENV/
    )
  })

  it('KEYCLOAK_JWKS_URL é opcional e, quando vem, precisa ser URL', () => {
    expect(validateEnv(valid).KEYCLOAK_JWKS_URL).toBeUndefined()
    const env = validateEnv({
      ...valid,
      KEYCLOAK_JWKS_URL:
        'http://keycloak:8080/realms/matheo-dev/protocol/openid-connect/certs',
    })
    expect(env.KEYCLOAK_JWKS_URL).toBe(
      'http://keycloak:8080/realms/matheo-dev/protocol/openid-connect/certs'
    )
    expect(() =>
      validateEnv({ ...valid, KEYCLOAK_JWKS_URL: 'not-a-url' })
    ).toThrow(/KEYCLOAK_JWKS_URL/)
  })

  it('a app não sobe sem URL, realm e client do Keycloak', () => {
    for (const key of [
      'KEYCLOAK_URL',
      'KEYCLOAK_REALM',
      'KEYCLOAK_CLIENT_ID',
    ] as const) {
      const { [key]: _removed, ...rest } = valid
      expect(() => validateEnv(rest)).toThrow(new RegExp(key))
    }
  })

  it('recusa nome de realm fora do padrão (minúsculas, números e hífen)', () => {
    expect(() => validateEnv({ ...valid, KEYCLOAK_REALM: 'Matheo Dev' })).toThrow(
      /KEYCLOAK_REALM/
    )
    expect(() => validateEnv({ ...valid, KEYCLOAK_REALM: '../master' })).toThrow(
      /KEYCLOAK_REALM/
    )
  })

  it('BrasilAPI tem URL e timeout padrão, e recusa timeout que não é número positivo', () => {
    const env = validateEnv(valid)
    expect(env.BRASILAPI_URL).toBe('https://brasilapi.com.br/api')
    expect(env.BRASILAPI_TIMEOUT_MS).toBe(5000)
    expect(
      validateEnv({ ...valid, BRASILAPI_TIMEOUT_MS: '1500' }).BRASILAPI_TIMEOUT_MS
    ).toBe(1500)
    expect(() => validateEnv({ ...valid, BRASILAPI_TIMEOUT_MS: '0' })).toThrow(
      /BRASILAPI_TIMEOUT_MS/
    )
  })
})
