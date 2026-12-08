/** Usuário autenticado que o JwtAuthGuard põe em `request.user`. */
export interface AuthUser {
  /** `sub` do token do Keycloak. */
  id: string
  /** Roles do realm (`realm_access.roles`). */
  roles: string[]
}
