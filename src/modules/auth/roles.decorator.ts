import { SetMetadata } from '@nestjs/common'

export const ROLES_KEY = 'roles'

/**
 * Restringe a rota a quem tem pelo menos uma das roles do realm (em inglês,
 * snake_case, ex.: `admin`, `sales_supervisor`). Sem `@Roles`, basta estar logado.
 * Toda rota com `@Roles` precisa de e2e provando o 403 (padrão de Testes).
 */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles)
