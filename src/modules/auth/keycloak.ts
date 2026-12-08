import type { ConfigService } from '@nestjs/config'
import type { Env } from '../../config/env'

/** `iss` dos tokens do realm: `<KEYCLOAK_URL>/realms/<KEYCLOAK_REALM>`. */
export function keycloakIssuer(config: ConfigService<Env, true>): string {
  const base = config.get('KEYCLOAK_URL', { infer: true }).replace(/\/+$/, '')
  return `${base}/realms/${config.get('KEYCLOAK_REALM', { infer: true })}`
}

/** Endpoint de chaves públicas (JWKS) do realm. */
export function keycloakJwksUrl(config: ConfigService<Env, true>): string {
  return (
    config.get('KEYCLOAK_JWKS_URL', { infer: true }) ??
    `${keycloakIssuer(config)}/protocol/openid-connect/certs`
  )
}

/** Roles do realm em `realm_access.roles`; ignora o que não for texto. */
export function realmRoles(payload: Record<string, unknown>): string[] {
  const access = payload.realm_access
  if (typeof access !== 'object' || access === null || !('roles' in access)) {
    return []
  }
  const { roles } = access
  return Array.isArray(roles) ?
      roles.filter((r): r is string => typeof r === 'string')
    : []
}
