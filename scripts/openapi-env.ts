/**
 * Placeholders de ambiente para o export do OpenAPI. Fica num módulo próprio,
 * importado antes do AppModule: os imports ES são avaliados antes do corpo do
 * script, e o ConfigModule valida o ambiente já no import do AppModule.
 * Nada conecta em lugar nenhum, então valores fictícios bastam.
 */
const placeholders: Record<string, string> = {
  DATABASE_URL: 'postgresql://openapi:openapi@localhost:5432/openapi',
  KEYCLOAK_URL: 'http://localhost:8080',
  KEYCLOAK_REALM: 'matheo-dev',
  KEYCLOAK_CLIENT_ID: 'matheo-api',
  CERT_ENCRYPTION_KEY: '00'.repeat(32),
  NFSE_ENV: 'fake',
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
}
for (const [key, value] of Object.entries(placeholders))
  process.env[key] ??= value
