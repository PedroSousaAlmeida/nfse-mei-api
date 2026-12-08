# MATHEO — Emissor de NFS-e para MEI (backend)

> English version: [README.md](../README.md). Este é o guia detalhado de desenvolvimento, em português.

API NestJS (Bun) que emite NFS-e pela API do Sistema Nacional NFS-e. Design: `docs/superpowers/specs/2026-09-11-nfse-emitter-backend-design.md`.

## Rodar local

```bash
cp .env.example .env
# gere a chave: bun -e "console.log(require('crypto').randomBytes(32).toString('hex'))" → CERT_ENCRYPTION_KEY
bun run keycloak:start   # Keycloak nativo, sem Docker (Java 21: brew install openjdk@21)
# ou, com Docker:         docker compose up -d postgres keycloak
bun install
bun run prisma:migrate
bun run dev            # http://localhost:3000/api/v0/health (recarrega a cada alteração de arquivo)
bun run serve          # mesma coisa SEM watch — use quando outra pessoa (ex.: o frontend) estiver consumindo a API
```

O `docker-compose.yml` é apenas para desenvolvimento local (credenciais padrão, portas administrativas expostas) e não deve ser usado como está em produção. Todas as portas publicadas (5432, 8080, 3000) ficam vinculadas a `127.0.0.1`, não acessíveis pela rede.

### Login (Keycloak)

A identidade fica no **Keycloak** (OIDC), como manda o padrão de autenticação da empresa. A API só valida o access token: assinatura pelo JWKS do realm, `iss` = `<KEYCLOAK_URL>/realms/<KEYCLOAK_REALM>`, `aud` contendo `KEYCLOAK_CLIENT_ID` (`matheo-api`) e `typ: Bearer` (ID token e refresh token são recusados). O `sub` é o usuário, e `realm_access.roles` alimenta o `@Roles(...)`. A app não sobe sem `KEYCLOAK_URL`, `KEYCLOAK_REALM` e `KEYCLOAK_CLIENT_ID`.

- **Sem Docker:** `bun run keycloak:start` baixa o Keycloak 26.8.2 (checksum conferido) para `~/.local/share/matheo-keycloak`, importa o realm e sobe em `http://localhost:8080` com heap limitado (cerca de 500 MB de RAM). `keycloak:stop` derruba, `keycloak:status` mostra o estado e `keycloak:reset` apaga o banco do Keycloak para reimportar o realm (use depois de mudar o JSON).
- **Com Docker:** serviço `keycloak` do compose, mesma versão e mesmo realm.
- **Realm de dev** exportado em `keycloak/matheo-dev-realm.json` (`matheo-dev`):
  - `matheo-frontend`: client público, PKCE S256, redirect `http://localhost:5173/callback`, front-channel logout;
  - `matheo-postman`: client público para o Postman;
  - `matheo-api`: só audience, não faz login;
  - cadastro self-service ligado, sem verificação de e-mail em dev;
  - role `user` para toda conta nova.
- **Usuário de dev:** `dev@matheo.local` / `matheo-dev`. É só para desenvolvimento local; nunca aponte para o Keycloak de produção.
- **Admin do Keycloak:** `http://localhost:8080/admin` (`admin` / `admin`).
- **API dentro do container** (`docker compose --profile full up`): `KEYCLOAK_URL` continua o endereço externo (casa com o `iss`), e `KEYCLOAK_JWKS_URL` aponta para o endereço interno da rede.

Containers (`NODE_ENV=production` no `Dockerfile`) sempre logam JSON estruturado; `LOG_PRETTY=true` força saída legível para humanos mesmo em produção.

## Testes, lint e qualidade

```bash
bun test                                  # unitários (test/, espelho de src/)
bun run test:coverage                     # unitários + gate de 80% (linhas e funções, por arquivo)
bun run test:e2e                          # e2e com Postgres real e gateway fake (precisa de E2E_DATABASE_URL ou DATABASE_URL migrado)
bun run lint                              # oxlint em src/, test/ e scripts/ (`any` é erro)
bun run typecheck                         # tsc --noEmit
bun audit --audit-level=high              # dependências vulneráveis
```

O gate de cobertura fica no `bunfig.toml` (`coverageThreshold`). Ficam fora da conta, como manda o padrão de testes: `*.module.ts`, controllers, DTOs, decorators de metadata, `main.ts`/`app.setup.ts`, o `PrismaService` (coberto pelo e2e) e o client gerado em `generated/`. Testes novos têm a descrição em português.

Sem Docker, o e2e roda num Postgres local: `createdb matheo_e2e`, `DATABASE_URL=postgresql://<user>@localhost:5432/matheo_e2e bunx --bun prisma migrate deploy` e `E2E_DATABASE_URL=<mesma url> bun run test:e2e`.

## Ambientes NFS-e

`NFSE_ENV=fake` (padrão) usa `FakeNfseGateway`. Com `producao-restrita`/`producao` a API exige `NFSE_SEFIN_URL`, `NFSE_ADN_URL` e um certificado A1 válido cadastrado em `PUT /companies/me/certificate`.

## Certificado de desenvolvimento

Com `NFSE_ENV=fake` qualquer `.pfx` válido serve. Gere um autoassinado com:

```bash
bun run scripts/dev-certificate.ts dev-cert.pfx dev-password
```

e envie em `PUT /api/v0/companies/me/certificate` (form-data: `file` + `password`). Arquivos `*.pfx` são ignorados pelo git. Esse certificado **não** é ICP-Brasil e será rejeitado pela API Nacional real.

## Health

`GET /api/v0/health` (público) devolve versão (`package.json`), `stage` (`alpha` enquanto a versão for 0.x; force com `APP_STAGE`), `apiVersion`, ambiente, `nfseEnv`, `commit` (`GIT_COMMIT`, injetado no build Docker via `--build-arg GIT_COMMIT=$(git rev-parse --short HEAD)`), runtime, uptime e um check de banco (`SELECT 1`). Responde **503** com `status: "degraded"` se o banco falhar — serve de healthcheck de container.

## Documentação OpenAPI e CORS

- **Swagger UI:** `http://localhost:3000/api/v0/docs` · **OpenAPI JSON:** `http://localhost:3000/api/v0/docs-json` (públicos). O JSON serve para gerar clients tipados no frontend, ex.: `npx openapi-typescript http://localhost:3000/api/v0/docs-json -o src/api/schema.d.ts`.
- **`docs/openapi.json`** é versionado no repo (gerado por `bun run openapi:export`; o CI falha se estiver desatualizado). Toda rota documenta request **e** response (`*ResponseModel`, paginação `{ data, page, limit, total }`, `ErrorResponse` com `requestId`), então dá para gerar tipos/clients direto dele.
- **CORS:** `CORS_ORIGINS` (lista separada por vírgula; default `http://localhost:5173`). Headers expostos ao browser: `x-request-id`, `Content-Disposition`.

## Endpoints

Todas as rotas, incluindo `/health`, vivem sob o prefixo `/api/v0`.

| Método | Rota                                              | Descrição                                                              |
| ------ | ------------------------------------------------- | ---------------------------------------------------------------------- |
| GET    | /api/v0/health                                    | health check (público)                                                 |
| POST   | /api/v0/companies                                 | cria a empresa do usuário                                              |
| GET    | /api/v0/companies/me                              | dados da empresa                                                       |
| PATCH  | /api/v0/companies/me                              | atualiza dados                                                         |
| PUT    | /api/v0/companies/me/certificate                  | multipart `file` (.pfx) + `password`                                   |
| POST   | /api/v0/invoices                                  | emite NFS-e                                                            |
| GET    | /api/v0/invoices?status=&page=&limit=             | lista                                                                  |
| GET    | /api/v0/invoices/:id                              | detalhe                                                                |
| GET    | /api/v0/invoices/:id/xml                          | XML da NFS-e                                                           |
| GET    | /api/v0/invoices/:id/pdf                          | DANFSe                                                                 |
| POST   | /api/v0/invoices/:id/cancel                       | `{ motivo }`                                                           |
| POST   | /api/v0/customers                                 | cria cliente (tomador) salvo                                           |
| GET    | /api/v0/customers?search=&page=&limit=            | lista clientes da empresa                                              |
| GET    | /api/v0/customers/:id                             | detalhe do cliente                                                     |
| PATCH  | /api/v0/customers/:id                             | atualiza cliente                                                       |
| DELETE | /api/v0/customers/:id                             | remove cliente (notas antigas ficam com `customerId = null`)           |
| GET    | /api/v0/alerts                                    | avisos da empresa (certificado, trial, notas paradas, lembrete do DAS) |
| GET    | /api/v0/audit-logs?page=&limit=&action=&from=&to= | extrato de ações (auditoria) da empresa                                |
| GET    | /api/v0/lookup/cnpj?cnpj=                         | dados públicos do CNPJ (BrasilAPI) para preencher formulários          |
| GET    | /api/v0/lookup/cep?cep=                           | endereço e código IBGE da cidade                                       |
| GET    | /api/v0/lookup/municipios?uf=                     | municípios da UF com o código IBGE                                     |
| GET    | /api/v0/lookup/feriados?ano=                      | feriados nacionais do ano                                              |

## Rastreabilidade

Toda resposta (sucesso ou erro) carrega o header `x-request-id`: reaproveita o que o client mandar (se for um valor válido) ou gera um `uuid`. Corpos de erro sempre trazem o mesmo valor em `requestId`, além de `statusCode`/`message`/`details?`. O `RequestContext` (AsyncLocalStorage) carrega `requestId`/`userId`/`ip`/`userAgent` durante o request e é consumido pelo logger e pela auditoria.

Logs são em JSON estruturado via `pino`, com `requestId`/`userId` mesclados em cada linha quando dentro de um request. `LOG_LEVEL` controla o nível (`fatal|error|warn|info|debug|trace`, default `info`); `LOG_PRETTY=true` liga saída colorida/legível para humanos (default: ligado só em `NODE_ENV=development`; containers rodam com `NODE_ENV=production` e logam JSON — use `LOG_PRETTY=true` para sobrepor). Se `pino-pretty` não estiver instalado, cai para JSON e avisa uma vez em `warn`. Uma linha `info` por request (`{ msg: 'request', method, path, statusCode, durationMs }`, sem query string); `/health` fica em `debug` para não poluir os logs de healthcheck.

## Auditoria

`audit_logs` é **append-only**: cada ação sensível (criar/atualizar empresa, subir certificado, criar/atualizar/remover cliente, emitir/rejeitar/cancelar nota, bloqueio por trial vencido) grava uma linha com `action`, `outcome` (`SUCCESS`/`FAILURE`), `statusCode`, `metadata` e o `requestId`/`userId`/`ip`/`userAgent` do request. Uma falha ao gravar a auditoria **nunca** derruba a ação do usuário — só é logada.

`GET /api/v0/audit-logs` lista, paginado e escopado à empresa do usuário logado, as ações mais recentes primeiro; `ip`/`userAgent` ficam só no banco (não voltam na API). **Nunca** guardamos segredos em `metadata` (senha de certificado, chave privada, token) — só identificadores e valores de negócio (CNPJ, chave de acesso, motivo, etc.). Retenção prevista: **5 anos** (documentado nesta versão; ainda sem job de expurgo automático).

## Trial

Toda empresa nasce com `plan = 'TRIAL'` e `trialEndsAt = createdAt + 30 dias` (`POST /companies`). Com o trial vencido, a API bloqueia com `402` (`details.trialEndsAt`) tudo que **cria ou altera** algo — emitir nota (`POST /invoices`) e criar/editar/excluir cliente (`POST`/`PATCH`/`DELETE /customers`) — mas libera tudo que só consulta ou usa o que já existe:

| Liberado com trial vencido                                                        | Bloqueado (`402`)                                          |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `GET/PATCH /companies/me`, `PUT /companies/me/certificate`                        | `POST /companies` (não afetado — empresa ainda não existe) |
| `GET /invoices`, `GET /invoices/:id`, `/xml`, `/pdf`, `POST /invoices/:id/cancel` | `POST /invoices`                                           |
| `GET /customers`, `GET /customers/:id`                                            | `POST/PATCH/DELETE /customers`                             |
| `GET /audit-logs`, `GET /alerts`, `GET /health`                                   | —                                                          |
| `GET /lookup/*` (cnpj, cep, municipios, feriados)                                 | —                                                          |

Cada bloqueio grava `trial.blocked` na auditoria. `GET /api/v0/companies/me` sempre mostra `plan` e `trialEndsAt`.

Para ativar manualmente uma empresa (sem gateway de pagamento nesta versão):

```sql
UPDATE companies SET plan = 'ACTIVE' WHERE cnpj = '...';
```

## Alertas

`GET /api/v0/alerts` devolve `{ alerts: [{ code, severity, message, data }] }` sobre a empresa do usuário logado, ordenado `critical` → `warning` → `info`: certificado ausente/vencido/a vencer em 30 dias, trial vencido/a vencer em 5 dias, e notas `PENDING` paradas há mais de 10 minutos sem confirmação do fisco. Liberado mesmo com trial vencido.

**Lembrete do DAS-MEI:** `DAS_DUE_SOON` (warning) nos 5 dias antes do vencimento e `DAS_DUE_TODAY` (critical) no dia, com `data: { competencia, vencimento, diasRestantes, feriadosConsiderados }`.

- A guia de uma competência vence no dia 20 do mês seguinte. Se o dia 20 não for dia útil (fim de semana ou feriado nacional), vence no primeiro dia útil seguinte.
- Os feriados vêm da BrasilAPI (`GET /lookup/feriados?ano=`, cache de 30 dias).
- O "hoje" segue o fuso de São Paulo.
- Com a BrasilAPI fora do ar, o cálculo usa só o fim de semana, `feriadosConsiderados` vem `false` e a mensagem avisa.
- Falha no cálculo nunca derruba os outros alertas.
- Prorrogações excepcionais do Comitê Gestor do Simples não entram no cálculo.
- O sistema não sabe se a guia já foi paga: o lembrete aparece todo mês.

## Consultas públicas (BrasilAPI)

`GET /api/v0/lookup/cnpj?cnpj=`, `/lookup/cep?cep=`, `/lookup/municipios?uf=` e `/lookup/feriados?ano=` consultam a [BrasilAPI](https://brasilapi.com.br) (pública, sem chave) para o front preencher o onboarding e o cadastro de tomador:

- **CNPJ:** razão social, `codigoMunicipio` (IBGE, 7 dígitos, o mesmo formato do `POST /companies`), e-mail, telefone, endereço, situação cadastral, MEI/Simples e CNAE principal. Os sócios (QSA) não são repassados.
- **Avisos que nunca bloqueiam:** `CNPJ_INACTIVE`, `CNPJ_EXCLUDED_FROM_MEI`, `CNPJ_NOT_MEI` e `CNPJ_MUNICIPALITY_UNKNOWN`. A base da BrasilAPI vem dos dados abertos da Receita e pode estar defasada: uma MEI recém-aberta pode ainda não aparecer. Opção e exclusão do MEI na mesma data (artefato da base) contam como nunca ter sido MEI.
- **Erros:** documento inválido → `400`, sem chamar a BrasilAPI (a máscara com espaço, ponto, hífen e barra é aceita; letras só nos 12 primeiros caracteres do CNPJ alfanumérico); não encontrado → `404` (só no CNPJ e no CEP, e só quando a BrasilAPI responde 404 em JSON: um 404 em HTML, de proxy ou URL errada, conta como indisponível; em municípios e feriados a UF ou o ano já foram validados, então 404 ou lista vazia é `503`); BrasilAPI fora do ar ou lenta (timeout `BRASILAPI_TIMEOUT_MS`, padrão 5 s) → `503`, e o front libera o preenchimento manual.
- **Cache em memória:** CNPJ 24 h, CEP 7 dias, municípios 30 dias, feriados 30 dias, "não encontrado" 1 h. Falha não fica em cache. Cheio (5 000 itens no CNPJ e no CEP), descarta primeiro os vencidos. O cache de feriados cabe os 300 anos aceitos (1900 a 2199), então girar anos não expulsa o ano corrente que o `GET /alerts` usa.
- **Privacidade:** o documento vai na query string, que o access log descarta, e não aparece em log de erro. Rate limit de 20/min no CNPJ e nos feriados e 30/min no CEP por cliente.
- **Acesso:** liberado para quem ainda não tem empresa (onboarding) e com trial vencido, porque só lê dado público.

## Códigos de tributação e NBS (tabelas oficiais)

`GET /api/v0/tax-codes/services`, `/tax-codes/services/:codigo` e `/tax-codes/nbs` servem as tabelas oficiais do Portal da NFS-e: a lista de serviços nacional e a NBS v2.0 (Anexo B) e a correlação item da LC 116 × NBS (Anexo VIII). A emissão recusa `codigoTributacao` e `codigoNbs` fora delas (`422 TAX_CODE_NOT_FOUND` / `NBS_CODE_NOT_FOUND`); a correlação só sugere.

- **Onde ficam:** `src/modules/tax-codes/data/tax-tables.json`, versionado e carregado em memória. As versões usadas estão em `sources`.
- **Gerar à mão:** `bun run tax-tables <anexo-b.xlsx> <anexo-viii.xlsx>` (precisa do `unzip`).
- **Conferir o portal:** `bun run tax-tables:update` baixa as versões mais novas e regenera o JSON só se mudaram; com `--summary <arquivo.md>`, escreve o que entrou, saiu e mudou.
- **Toda semana:** o workflow `tax-tables.yml` roda isso na segunda às 8h. Se houver versão nova, envia o branch `chore/tax-tables-update` e abre uma issue (label `tax-tables`) com o resumo e o link do PR, que já vem com `Closes #<issue>`. O PR é aberto por uma pessoa, para passar pela revisão e pelo CI. Código removido da tabela passa a ser recusado na emissão, então leia o resumo antes do merge.
- **Travas:** só baixa de `https://www.gov.br/nfse/`, com limite de 20 MB; não volta para versão mais velha que a do JSON; recusa tabela vazia ou que perca mais de 20% dos códigos de uma vez (sinal de planilha com layout novo), e aí o job falha em vez de abrir a issue.
- **Se sair outra versão com o PR aberto:** o job refaz o branch e comenta no PR. Feche e reabra o PR para o CI rodar no commit novo.
- **Agendamento:** o GitHub só agenda o arquivo da `main` e desliga o agendamento depois de 60 dias sem atividade no repo. Para rodar na hora: Actions → "Tabelas oficiais da NFS-e" → Run workflow.

## Validação de documento (CPF/CNPJ)

`CreateCompanyDto.cnpj`, `CreateCustomerDto.documento`/`UpdateCustomerDto.documento` e `CreateInvoiceDto.tomadorDocumento` validam o **dígito verificador** de CPF/CNPJ (mod-11), não só formato/tamanho — sequências com o mesmo caractere repetido também são rejeitadas. Documento inválido → `400` com mensagem citando o campo (`"<campo> must be a valid CPF or CNPJ"` / `"<campo> must be a valid CNPJ"`).

**CNPJ alfanumérico (IN RFB 2.229/2024, em vigor desde julho/2026):**

- O formato tem 14 caracteres: os 12 primeiros em `A-Z` ou `0-9` e os 2 últimos (DV) numéricos. No cálculo do DV, cada caractere vale o código ASCII − 48 (`A` = 17 … `Z` = 42), com os mesmos pesos e módulo 11.
- A API aceita minúsculas e com espaços nas pontas, e **guarda e devolve em maiúsculas, sem máscara** (ex.: `12ABC34501DE35`). As colunas já eram texto, então não houve migration.
- A busca pelo início do documento em `/customers` e `/invoices` não diferencia maiúsculas.
- `/lookup/cnpj` aceita a máscara com letras (`12.ABC.345/01DE-35`). A BrasilAPI aceita o formato e responde `404` para CNPJ que ainda não tem na base.
- No XML da DPS e no evento de cancelamento, o CNPJ do prestador, do tomador e do autor podem ter letras, e a chave de acesso (que leva o CNPJ do emitente) passa a ser 50 caracteres `A-Z0-9`. Segue a NT 009/2026 da NFS-e, que transformou os campos de CNPJ do leiaute em texto. **Ainda não validado contra a API Nacional real** (`producao-restrita`), que continua pendente de certificado ICP.
- CPF não muda: só dígitos.

## Versionamento e pipeline

O projeto segue [SemVer](https://semver.org) e o fluxo de branches da empresa: `<tipo>/*` → `dev` → `qas` → `main`, sempre por PR. Enquanto estiver em alfa o _major_ fica em `0`. A versão em `package.json` é a fonte da verdade:

- `docs/collections/*.postman_collection.json` deve ter `info.version` igual (`bun run version:check` valida).
- O **bump** é feito na `dev`, antes do PR `dev` → `qas`, num commit `chore(release): X.Y.Z`. O job **Bump de versão** do CI recusa PR para `qas`/`main` com versão já lançada ou não maior que a última release.
- **`ci.yml`** (PR para `dev`/`qas`/`main` e push na `dev`): auditoria de dependências, lint, typecheck, testes com cobertura, e2e com Postgres, versão/OpenAPI e build da imagem Docker com smoke test em `/health`.
- **`gitleaks.yml`**: varredura de segredos em push e PR das branches longas.
- **`release-rc.yml`** (push em `qas` e em `hotfix/**`): roda o CI e cria a tag `vX.Y.Z-rc.N` + GitHub pre-release.
- **`release.yml`** (push em `main`): cria a tag oficial `vX.Y.Z` + GitHub Release. Não faz deploy.
- Tags são criadas só pelos workflows. As actions de terceiros ficam fixadas por SHA, e o Dependabot abre PRs semanais para a `dev`.

## Postman

Importe `docs/collections/matheo-nfse-api.postman_collection.json` e o environment `docs/collections/local.postman_environment.json`. A collection já vem com **OAuth 2.0 (Authorization Code + PKCE)** apontando para o realm de dev (client público `matheo-postman`, sem secret): suba o Keycloak, abra _Authorization_ na collection, clique em _Get New Access Token_ e entre com `dev@matheo.local` / `matheo-dev`. O request `POST /invoices` salva o `id` retornado em `invoiceId` para os requests seguintes. Ao criar uma collection nova, use a mesma versão do `package.json` em `info.version`.
