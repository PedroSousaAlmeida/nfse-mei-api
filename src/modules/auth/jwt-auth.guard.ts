import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Reflector } from '@nestjs/core'
import { errors as joseErrors, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { RequestContext } from '../../common/request-context'
import type { Env } from '../../config/env'
import type { AuthUser } from './auth-user'
import { JWKS } from './jwks.provider'
import { keycloakIssuer, realmRoles } from './keycloak'
import { IS_PUBLIC_KEY } from './public.decorator'

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name)
  private readonly issuer: string
  private readonly audience: string

  constructor(
    config: ConfigService<Env, true>,
    private readonly reflector: Reflector,
    @Inject(JWKS) private readonly jwks: JWTVerifyGetKey
  ) {
    this.issuer = keycloakIssuer(config)
    this.audience = config.get('KEYCLOAK_CLIENT_ID', { infer: true })
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublic) return true

    const request = context.switchToHttp().getRequest()
    const header: string | undefined = request.headers?.authorization
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer token')
    }

    try {
      const { payload } = await jwtVerify(
        header.slice('Bearer '.length),
        this.jwks,
        {
          issuer: this.issuer,
          audience: this.audience,
          algorithms: ['RS256', 'ES256'],
        }
      )
      // Só access token: o Keycloak marca ID token como 'ID' e refresh como 'Refresh'.
      if (!payload.sub || payload.typ !== 'Bearer') {
        throw new UnauthorizedException('Invalid token')
      }
      const user: AuthUser = { id: payload.sub, roles: realmRoles(payload) }
      request.user = user
      RequestContext.set({ userId: payload.sub })
      return true
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error
      }
      if (error instanceof joseErrors.JOSEError && !isJwksUnavailable(error)) {
        this.logger.debug(`Token rejected: ${error.code ?? error.name}`)
        throw new UnauthorizedException('Invalid token')
      }
      this.logger.error(
        'Token verification failed',
        error instanceof Error ? error.stack : String(error)
      )
      throw new ServiceUnavailableException('Token verification unavailable')
    }
  }
}

/**
 * Falha ao buscar as chaves (timeout, HTTP != 200, corpo inválido) é
 * indisponibilidade do Keycloak, não token ruim: responde 503 para o front não
 * deslogar o usuário. O jose usa um JOSEError genérico para HTTP != 200.
 */
function isJwksUnavailable(error: InstanceType<typeof joseErrors.JOSEError>) {
  return (
    error instanceof joseErrors.JWKSTimeout ||
    error instanceof joseErrors.JWKSInvalid ||
    error.code === joseErrors.JOSEError.code
  )
}
