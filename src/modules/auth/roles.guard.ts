import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { AuthUser } from './auth-user'
import { IS_PUBLIC_KEY } from './public.decorator'
import { ROLES_KEY } from './roles.decorator'

/** Guard global (depois do JwtAuthGuard): aplica o `@Roles(...)` da rota. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()]
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true
    }
    const required = this.reflector.getAllAndOverride<string[] | undefined>(
      ROLES_KEY,
      targets
    )
    if (!required || required.length === 0) return true

    const user: AuthUser | undefined = context.switchToHttp().getRequest().user
    if (user && required.some((role) => user.roles.includes(role))) {
      return true
    }
    throw new ForbiddenException('Insufficient role')
  }
}
