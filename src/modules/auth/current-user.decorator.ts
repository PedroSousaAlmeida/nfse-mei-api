import { createParamDecorator, ExecutionContext } from '@nestjs/common'
import type { AuthUser } from './auth-user'

export type { AuthUser } from './auth-user'

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    return ctx.switchToHttp().getRequest().user
  }
)
