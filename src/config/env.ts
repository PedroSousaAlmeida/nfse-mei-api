import { z } from 'zod'

const schema = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.url(),
    // Keycloak (Autenticacao e Autorizacao do vault): a app não sobe sem eles.
    KEYCLOAK_URL: z.url(),
    KEYCLOAK_REALM: z
      .string()
      .regex(
        /^[a-z0-9][a-z0-9-]*$/,
        'KEYCLOAK_REALM must contain only lowercase letters, digits and hyphens'
      ),
    // Audience exigida no access token (o client da API no realm).
    KEYCLOAK_CLIENT_ID: z.string().min(1),
    // Só quando a API roda num container: endereço interno para buscar as chaves.
    KEYCLOAK_JWKS_URL: z.url().optional(),
    // BrasilAPI (consulta pública de CNPJ, CEP e municípios IBGE)
    BRASILAPI_URL: z.url().default('https://brasilapi.com.br/api'),
    BRASILAPI_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
    CERT_ENCRYPTION_KEY: z
      .string()
      .regex(
        /^[0-9a-fA-F]{64}$/,
        'CERT_ENCRYPTION_KEY must be 32 bytes encoded as 64 hex chars'
      ),
    NFSE_ENV: z.enum(['fake', 'producao-restrita', 'producao']).default('fake'),
    NFSE_SEFIN_URL: z.url().optional(),
    NFSE_ADN_URL: z.url().optional(),
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    APP_STAGE: z.enum(['alpha', 'beta', 'rc', 'stable']).optional(),
    GIT_COMMIT: z.string().min(1).optional(),
    MEI_ANNUAL_LIMIT: z.coerce.number().positive().default(81000),
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:5173')
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean)
      ),
    LOG_LEVEL: z
      .enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace'])
      .default('info'),
    LOG_PRETTY: z
      .string()
      .optional()
      .transform((v) =>
        v === undefined ? undefined : v === 'true' || v === '1'
      ),
  })
  .superRefine((env, ctx) => {
    if (env.NFSE_ENV !== 'fake') {
      for (const key of ['NFSE_SEFIN_URL', 'NFSE_ADN_URL'] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when NFSE_ENV=${env.NFSE_ENV}`,
          })
        }
      }
    }
  })

export type Env = z.infer<typeof schema>

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = schema.safeParse(raw)
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `${i.path.join('.')}: ${i.message}`
    )
    throw new Error(`Invalid environment:\n${lines.join('\n')}`)
  }
  return result.data
}
