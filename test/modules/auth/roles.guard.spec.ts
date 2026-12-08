import { describe, expect, it } from 'bun:test'
import { ExecutionContext, ForbiddenException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { IS_PUBLIC_KEY } from '@/modules/auth/public.decorator'
import { ROLES_KEY } from '@/modules/auth/roles.decorator'
import { RolesGuard } from '@/modules/auth/roles.guard'

function build(
  user: { id: string; roles: string[] } | undefined,
  meta: { roles?: string[]; isPublic?: boolean }
) {
  const context = {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => 'h',
    getClass: () => 'c',
  } as unknown as ExecutionContext
  const reflector = {
    getAllAndOverride: (key: string) =>
      key === ROLES_KEY ? meta.roles
      : key === IS_PUBLIC_KEY ? meta.isPublic
      : undefined,
  } as unknown as Reflector
  return { guard: new RolesGuard(reflector), context }
}

describe('RolesGuard', () => {
  it('rota sem @Roles libera qualquer usuário logado', () => {
    const { guard, context } = build({ id: 'u1', roles: [] }, {})
    expect(guard.canActivate(context)).toBe(true)
  })

  it('libera quem tem uma das roles pedidas', () => {
    const { guard, context } = build(
      { id: 'u1', roles: ['user', 'admin'] },
      { roles: ['admin', 'sales_supervisor'] }
    )
    expect(guard.canActivate(context)).toBe(true)
  })

  it('recusa com 403 quem não tem nenhuma das roles pedidas', () => {
    const { guard, context } = build(
      { id: 'u1', roles: ['user'] },
      { roles: ['admin'] }
    )
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException)
  })

  it('recusa com 403 quando a rota pede role e não há usuário', () => {
    const { guard, context } = build(undefined, { roles: ['admin'] })
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException)
  })

  it('rota @Public() não checa role', () => {
    const { guard, context } = build(undefined, {
      roles: ['admin'],
      isPublic: true,
    })
    expect(guard.canActivate(context)).toBe(true)
  })
})
