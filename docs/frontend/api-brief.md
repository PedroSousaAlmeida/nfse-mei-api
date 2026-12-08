# MATHEO — brief da API para o frontend

Documento para quem vai desenhar/implementar as primeiras telas. Descreve o que a API já faz hoje (v0.4.0), como autenticar, os contratos de cada endpoint e os estados que a UI precisa representar.

## 1. O produto em uma frase

Um MEI (microempreendedor) cadastra sua empresa e o certificado digital uma vez, e a partir daí **emite, consulta, baixa (PDF/XML) e cancela notas fiscais de serviço (NFS-e)** em poucos cliques. Público: MEIs que hoje emitem nota manualmente no portal do governo.

## 2. Arquitetura que o frontend enxerga

```
[Frontend SPA] --login--> [Keycloak] (identidade: cadastro, login, senha)
      |                       |
      |  Bearer JWT (aud contém matheo-api)
      v
[API NestJS]  http://localhost:3000/api/v0
```

- **Keycloak** cuida de cadastro e login (OIDC). O frontend nunca lida com senha: redireciona para o Keycloak (Authorization Code + PKCE S256, client público `matheo-frontend`, ex.: `oidc-client-ts`) e recebe um _access token_ cujo `aud` já contém `matheo-api`.
- A API só valida o token. O `sub` do token identifica o usuário. **1 usuário = 1 empresa** nesta versão.
- Todas as rotas ficam sob **`/api/v0`**. Todas exigem `Authorization: Bearer <token>`, exceto `GET /health`.
- `GET /health` (público) devolve `{ status, version, stage, apiVersion, environment, nfseEnv, commit, runtime, uptimeSeconds, timestamp, checks.database }` — o front pode mostrar `version`/`stage` no rodapé e usar `status` (`ok`/`degraded`, HTTP 200/503) numa página de status.

### 2.0 OpenAPI (fonte dos tipos) e CORS

- **Swagger UI:** `GET /api/v0/docs` · **OpenAPI 3 JSON:** `GET /api/v0/docs-json` — ambos públicos. O mesmo documento está versionado em **`docs/openapi.json`** (o CI garante que está em dia). Desde a v0.3.2 ele descreve **requests e responses** de todas as rotas (`CompanyResponseModel`, `InvoiceResponseModel`, `CustomerResponseModel`, `AlertsResponseModel`, `AuditLogResponseModel`, `HealthResponseModel`, paginação e `ErrorResponse`), então o codegen (`openapi-typescript`, `orval`) gera os tipos de resposta também — não precisa escrever schemas à mão; se quiser validar em runtime, gere os schemas Zod a partir do JSON (`openapi-zod-client`). Gere o client tipado a partir do JSON (`openapi-typescript` / `orval` / `openapi-fetch`) em vez de escrever tipos à mão; este brief continua sendo a referência de **fluxos, estados e UX**, o OpenAPI é a referência de **contratos**.
- **CORS:** a API libera as origens de `CORS_ORIGINS` (dev: `http://localhost:5173`). Se o front rodar em outra porta, ajuste o `.env` da API. Headers expostos: `x-request-id`, `Content-Disposition`.

### 2.1 Configuração do Keycloak para a SPA (desde a v0.5.0)

- **Issuer:** `http://localhost:8080/realms/matheo-dev` (discovery em `/.well-known/openid-configuration`). Suba com `bun run keycloak:start` no repo do back (sem Docker) ou `docker compose up -d keycloak`.
- **Client:** `matheo-frontend`, público, PKCE S256. Redirect `http://localhost:5173/callback`, post-logout `http://localhost:5173`, web origin `http://localhost:5173`, front-channel logout ligado.
- **Scopes:** `openid profile email`. Não precisa de `resource` nem de scope extra: um audience mapper no client já põe `matheo-api` no `aud` do access token.
- **Mande para a API só o access token.** O ID token é recusado com 401, porque o `aud` é o `matheo-frontend` e o `typ` é `ID`.
- **Cadastro self-service:** ligado. O botão "Criar conta" pode abrir o login com `prompt=create`, que o Keycloak 26.8 suporta (está em `prompt_values_supported`), ou o endpoint `/protocol/openid-connect/registrations`. Em dev não há verificação de e-mail.
- **Usuário de dev:** `dev@matheo.local` / `matheo-dev`.
- **Roles:** `realm_access.roles` traz `user` para toda conta. A API não exige role em nenhuma rota hoje, então não condicione telas por role.
- O realm está versionado no back em `keycloak/matheo-dev-realm.json`.

## 3. Convenções da API

- JSON em UTF-8; datas em ISO 8601 (`2026-09-12T18:59:43.134Z`); dinheiro como **string decimal com 2 casas** na resposta (`"150.00"`) e **número** na requisição (`150` ou `150.5`).
- Documentos e telefone vão **sem máscara**. CPF e telefone: só dígitos (`"12345678909"`, `"11999999999"`). CNPJ: numérico (`"11222333000181"`) ou **alfanumérico** desde a v0.8.0 (`"12ABC34501DE35"`: 12 caracteres `A-Z0-9` + 2 dígitos verificadores, DV por ASCII − 48). A API aceita minúsculas e **devolve sempre em maiúsculas**. CPF/CNPJ passam por validação de **dígito verificador** (não é só formato/tamanho) — DV inválido ou o mesmo caractere repetido (`"00000000000"`) é rejeitado com `400`. A busca pelo início do documento em `/customers` e `/invoices` não diferencia maiúsculas. Na tela, mascare como `XX.XXX.XXX/XXXX-DD` com letras maiúsculas.
- Toda resposta (sucesso ou erro) traz o header **`x-request-id`** (usa o que o client mandar, se for um valor válido; senão a API gera um). Guarde-o nos logs do front e mostre-o em telas de erro/suporte — é o identificador para cruzar com os logs do backend.
- Erros sempre no formato, agora com `requestId` (= o mesmo valor do header `x-request-id` da resposta):

```json
{
  "statusCode": 422,
  "message": "NFS-e rejected by the national API",
  "details": { "...": "..." },
  "requestId": "a1b2c3d4-..."
}
```

| Código | Quando                                                                                                                                                                                                                 | O que a UI faz                                                                         |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 400    | corpo inválido (`message: "Validation failed"`, `details: ["cnpj must be a valid CNPJ", "documento must be a valid CPF or CNPJ", ...]`)                                                                                | mostrar erros por campo (as mensagens citam o nome do campo)                           |
| 401    | sem token / token inválido ou expirado                                                                                                                                                                                 | renovar token pelo SDK ou mandar pro login                                             |
| 404    | empresa ainda não cadastrada (`GET /companies/me`) ou nota não encontrada                                                                                                                                              | onboarding / lista vazia                                                               |
| 409    | já existe empresa para o usuário; CNPJ já usado; documento de cliente já cadastrado; cancelar nota que não está `ISSUED`; emissão concorrente                                                                          | mensagem direta                                                                        |
| 422    | certificado ausente (`details.code: "CERTIFICATE_MISSING"`) ou vencido (`"CERTIFICATE_EXPIRED"` + `details.expiredAt`); **nota rejeitada pelo fisco** (`details.invoiceId`, `details.code` do fisco, `details.reason`) | destacar o motivo; oferecer corrigir e reemitir                                        |
| 402    | trial de 30 dias vencido, em rota bloqueada (`details.trialEndsAt`) — ver seção 5.1 para quais rotas                                                                                                                   | tela de planos                                                                         |
| 429    | limite de requisições (60/min geral, 10/min para emitir, 20/min em `/lookup/cnpj` e `/lookup/feriados`, 30/min em `/lookup/cep`)                                                                                       | aguardar                                                                               |
| 502    | API Nacional fora do ar — nota fica `PENDING`                                                                                                                                                                          | avisar "tente de novo em instantes"; a nota aparece na lista como pendente             |
| 503    | Keycloak/JWKS inacessível; em `/lookup/*`, BrasilAPI fora do ar ou lenta                                                                                                                                               | tela de erro genérica; em `/lookup/*`, **não** bloqueie: libere o preenchimento manual |
| 500    | erro interno                                                                                                                                                                                                           | tela de erro genérica                                                                  |

Paginação: `?page=1&limit=20` → `{ "data": [...], "page": 1, "limit": 20, "total": 37 }`.

## 4. Endpoints

### 4.1 Empresa

**`GET /companies/me`** → 200 `Company` | 404 se ainda não cadastrou (→ onboarding).

**`POST /companies`** — cria a empresa do usuário (uma vez).

```json
{
  "cnpj": "11222333000181", // obrigatório, 14 caracteres (numérico ou alfanumérico), sem máscara
  "razaoSocial": "Minha MEI LTDA", // 2–150
  "inscricaoMunicipal": "123456", // opcional
  "codigoMunicipio": "3550308", // obrigatório, código IBGE de 7 dígitos (São Paulo = 3550308)
  "email": "contato@exemplo.com", // opcional
  "telefone": "11999999999" // opcional, 10–11 dígitos
}
```

→ 201 `Company` · 409 se já tem empresa ou CNPJ já usado.

**`PATCH /companies/me`** — mesmos campos, todos opcionais, **exceto `cnpj`** (não muda). → 200 `Company`.

**`PUT /companies/me/certificate`** — upload do certificado A1. `multipart/form-data` com `file` (arquivo `.pfx`, máx. 10 KB) e `password` (texto). → 200 `Company` · 422 senha errada/arquivo inválido.

`Company`:

```json
{
  "id": "uuid",
  "cnpj": "11222333000181",
  "razaoSocial": "Minha MEI LTDA",
  "inscricaoMunicipal": "123456",
  "codigoMunicipio": "3550308",
  "email": "contato@exemplo.com",
  "telefone": "11999999999",
  "hasCertificate": true,
  "certificateExpiry": "2027-09-12T16:42:00.000Z",
  "plan": "TRIAL",
  "trialEndsAt": "2026-10-12T00:00:00.000Z",
  "createdAt": "...",
  "updatedAt": "..."
}
```

O certificado em si **nunca** volta na API. A UI só mostra `hasCertificate` e a validade (alertar quando faltar < 30 dias).

`plan` é `"TRIAL"` ou `"ACTIVE"`; `trialEndsAt` marca o fim dos 30 dias contados a partir do `POST /companies`. Ver seção 5 para o que acontece quando o trial vence.

### 4.2 Notas (invoices)

**`POST /invoices`** — emite uma NFS-e (síncrono: a resposta já traz o resultado do fisco).

O tomador (cliente) é identificado de uma destas duas formas — **exatamente uma**, nunca as duas nem nenhuma (senão `400`):

- `"customerId": "uuid"` — um cliente salvo (ver 4.3); ou
- `"tomadorDocumento"` + `"tomadorNome"` (+ `"tomadorEmail"` opcional) — dados soltos. Nesse caso pode mandar `"saveCustomer": true` para salvar automaticamente esse tomador como cliente da empresa (fica disponível em `/customers` depois).

```json
{
  "customerId": "uuid", // opcional — exclusivo com tomadorDocumento/tomadorNome
  "tomadorDocumento": "12345678909", // obrigatório sem customerId — CPF (11) ou CNPJ (14) do cliente
  "tomadorNome": "Cliente Exemplo", // obrigatório sem customerId — 2–150
  "tomadorEmail": "cliente@x.com", // opcional
  "saveCustomer": true, // opcional — só com tomadorDocumento/tomadorNome
  "descricao": "Consultoria em TI", // 1–2000
  "valor": 150.0, // > 0, até 2 casas, máx 9.999.999.999,99
  "codigoTributacao": "01.01.01", // código nacional de tributação (NN.NN.NN); precisa existir na lista oficial (seção 4.8)
  "codigoNbs": "1.1502.10.00" // opcional — NBS, com ou sem máscara; precisa existir na NBS v2.0 (seção 4.8)
}
```

→ 201 `Invoice` com `status: "ISSUED"` · 400 `customerId` e `tomador*` juntos ou nenhum dos dois · 402 trial vencido (ver seção 5) · 422 rejeitada (`details.code`, `details.reason`; a nota fica salva como `REJECTED`) · 422 sem certificado (`details.code: "CERTIFICATE_MISSING"`) ou vencido (`"CERTIFICATE_EXPIRED"`, `details.expiredAt`); sem `details.reason`, então não confunda com rejeição do fisco · o mesmo vale para o cancelamento e o PDF · 422 `details.code` `TAX_CODE_NOT_FOUND` (código de tributação fora da lista oficial) ou `NBS_CODE_NOT_FOUND` (NBS fora da tabela), sem criar a nota; o erro de certificado vem antes · 502 fisco fora (nota fica `PENDING`) · 409 emissão concorrente (repetir).

**`GET /invoices?status=&search=&from=&to=&page=&limit=`** → lista paginada, mais recentes primeiro. `status` ∈ `PENDING | ISSUED | REJECTED | CANCELLED`; `search` casa com o nome do tomador (contém, sem case), o início do documento ou o número exato da NFS-e; `from`/`to` (ISO date-time) filtram pela data de emissão — para "mês de setembro" mande `from=2026-09-01T03:00:00Z&to=2026-10-01T02:59:59Z` (fuso -03:00).

**`GET /invoices/summary`** → KPIs do painel, calculados no servidor (não some no client):

```json
{
  "month": { "count": 2, "total": "150.00", "start": "2026-09-01T03:00:00.000Z" },
  "year": {
    "count": 12,
    "total": "4350.00",
    "start": "2026-01-01T03:00:00.000Z"
  },
  "byStatus": { "PENDING": 0, "ISSUED": 12, "REJECTED": 1, "CANCELLED": 2 },
  "annualLimit": "81000.00",
  "annualUsagePct": 5.4
}
```

`total` soma só notas **ISSUED** (canceladas/rejeitadas/pendentes não contam como faturamento); mês/ano seguem o calendário fiscal em `America/Sao_Paulo`. `annualLimit` vem da configuração (`MEI_ANNUAL_LIMIT`, hoje R$ 81.000) — mostre uma barra "X% do teto anual" e alerte perto de 100%.

**`GET /invoices/:id`** → `Invoice`.

**`GET /invoices/:id/xml`** → `application/xml` (só `ISSUED`/`CANCELLED`; 404 se não emitida).

**`GET /invoices/:id/pdf`** → `application/pdf` (DANFSe), `Content-Disposition: inline`. Abrir em nova aba ou baixar.

**`POST /invoices/:id/cancel`** — `{ "motivo": "texto de 15 a 255 caracteres" }` → 200 `Invoice` com `status: "CANCELLED"` · 409 se não está `ISSUED` · 422 fisco recusou.

`Invoice`:

```json
{
  "id": "uuid",
  "companyId": "uuid",
  "status": "ISSUED",
  "dpsNumero": 7,
  "dpsSerie": "1",
  "customerId": null,
  "tomadorDocumento": "12345678909",
  "tomadorNome": "Cliente Exemplo",
  "tomadorEmail": null,
  "descricao": "Consultoria em TI",
  "valor": "150.00",
  "codigoTributacao": "01.01.01",
  "codigoNbs": "1.1502.10.00", // null quando a nota foi emitida sem NBS
  "chaveAcesso": "35503082...50 caracteres (0-9/A-Z)",
  "numeroNfse": "7",
  "rejectionReason": null,
  "cancelledAt": null,
  "cancelReason": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

### 4.3 Tomadores (customers)

Clientes salvos da empresa, para reaproveitar em novas notas sem redigitar. Sempre escopados à empresa do usuário logado (nunca aparece cliente de outra empresa).

| Método   | Rota                              | Body / query                                                                                        | Resposta                                                   |
| -------- | --------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `POST`   | `/customers`                      | `{ "documento": "11444777000161", "nome": "Empresa Cliente", "email"?: "...", "telefone"?: "..." }` | 201 `Customer` · 409 documento já cadastrado               |
| `GET`    | `/customers?search=&page=&limit=` | `search` filtra por nome (contém, sem case) ou início do documento                                  | paginado `{ data, page, limit, total }`, ordem por nome    |
| `GET`    | `/customers/:id`                  | —                                                                                                   | `Customer` · 404                                           |
| `PATCH`  | `/customers/:id`                  | qualquer campo acima                                                                                | `Customer` · 409                                           |
| `DELETE` | `/customers/:id`                  | —                                                                                                   | 204 (notas antigas ficam intactas, com `customerId: null`) |

`Customer`:

```json
{
  "id": "uuid",
  "documento": "11444777000161",
  "nome": "Empresa Cliente",
  "email": "fin@cliente.com",
  "telefone": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

UI sugerida no formulário de nota: campo "Cliente" com autocomplete (busca em `/customers?search=`); ao escolher, preenche e trava documento/nome e manda `customerId`; opção "novo cliente" abre os campos livres de tomador + checkbox "salvar este cliente" (manda `saveCustomer: true`).

### 4.4 Estados de uma nota

```
POST /invoices ──> PENDING ──(fisco aceitou)──> ISSUED ──(cancel)──> CANCELLED
                      │
                      └──(fisco rejeitou)──> REJECTED   (final; corrigir e emitir uma nova)
PENDING que ficou (fisco fora do ar) aparece na lista até ser reconciliada (futuro).
```

| Status    | Cor sugerida | Ações disponíveis                                                              |
| --------- | ------------ | ------------------------------------------------------------------------------ |
| ISSUED    | verde        | ver, PDF, XML, cancelar                                                        |
| CANCELLED | cinza        | ver, PDF, XML                                                                  |
| REJECTED  | vermelho     | ver motivo (`rejectionReason`), "emitir novamente" (pré-preenche o formulário) |
| PENDING   | amarelo      | ver; sem ações                                                                 |

### 4.5 Alertas

**`GET /alerts`** → `{ "alerts": [{ "code": "...", "severity": "info" | "warning" | "critical", "message": "texto em pt-BR pronto pra exibir", "data": { "...": "..." } }] }`. Lista ordenada `critical` → `warning` → `info`; array vazio quando não há nada a avisar. Liberado mesmo com trial vencido (é justamente onde a UI descobre isso).

| code                   | severity | quando aparece                                                     | `data`                                                             | sugestão de UI                                                                                |
| ---------------------- | -------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `CERTIFICATE_MISSING`  | warning  | empresa sem certificado cadastrado                                 | —                                                                  | banner "cadastre o certificado" com atalho para a tela Empresa                                |
| `CERTIFICATE_EXPIRED`  | critical | certificado vencido                                                | `{ expiredAt }`                                                    | banner vermelho fixo, bloqueia otimisticamente a emissão na UI (a API já vai recusar com 422) |
| `CERTIFICATE_EXPIRING` | warning  | certificado vence em ≤ 30 dias                                     | `{ expiresAt, daysLeft }`                                          | aviso "vence em X dia(s)"                                                                     |
| `TRIAL_EXPIRED`        | critical | trial vencido                                                      | `{ trialEndsAt }`                                                  | redirecionar/oferecer tela de planos                                                          |
| `TRIAL_ENDING`         | warning  | plano TRIAL, faltam ≤ 5 dias                                       | `{ trialEndsAt, daysLeft }`                                        | aviso "trial termina em X dia(s)"                                                             |
| `INVOICES_PENDING`     | warning  | há notas `PENDING` criadas há mais de 10 min (fisco não confirmou) | `{ count }`                                                        | aviso "N nota(s) aguardando confirmação"; sugerir consultar depois                            |
| `DAS_DUE_SOON`         | warning  | faltam até 5 dias para o vencimento do DAS-MEI (desde a v0.7.0)    | `{ competencia, vencimento, diasRestantes, feriadosConsiderados }` | lembrete "DAS de outubro/2026 vence em 23/11"; link para o PGMEI                              |
| `DAS_DUE_TODAY`        | critical | o DAS-MEI vence hoje                                               | idem                                                               | destaque no topo do dashboard                                                                 |

Uso sugerido: chamar `GET /alerts` ao entrar no dashboard e mostrar os `critical` como banner fixo, os `warning` como lista de avisos dispensável na sessão (não persiste dispensa no backend).

### 4.6 Auditoria (extrato de ações)

**`GET /audit-logs?page=&limit=&action=&from=&to=`** → paginado `{ data, page, limit, total }`, mais recentes primeiro. `action` filtra por ação exata; `from`/`to` (ISO 8601) filtram por `occurredAt`. Liberado com trial vencido.

Cada item: `{ id, occurredAt, action, entityType, entityId, outcome: "SUCCESS" | "FAILURE", statusCode, metadata, requestId }`. Pense nisso como o "extrato de ações" da conta — útil numa tela tipo "atividade recente" ou "histórico" na área da empresa. Ações registradas hoje: `company.created`, `company.updated`, `certificate.uploaded`, `customer.created`, `customer.updated`, `customer.deleted`, `invoice.emitted`, `invoice.rejected`, `invoice.pending`, `invoice.cancelled`, `invoice.cancel_rejected`, `trial.blocked`. `metadata` varia por ação (ex.: `invoice.emitted` traz `{ dpsNumero, chaveAcesso, numeroNfse, valor, tomadorDocumento, customerId }`); trate como um objeto livre para exibir "cru" ou mapear ação a ação conforme a UI evoluir.

### 4.7 Consultas públicas para preencher formulários (desde a v0.6.0)

A API consulta a BrasilAPI por você (não chame a BrasilAPI direto do front). Todas exigem token, mas funcionam **antes de existir empresa** (onboarding) e com trial vencido.

**`GET /lookup/cnpj?cnpj=`** (com ou sem máscara: espaço, ponto, hífen e barra; CNPJ alfanumérico aceito desde a v0.8.0, caractere fora de `A-Z0-9` dá `400`) → dados públicos do CNPJ:

```json
{
  "cnpj": "11222333000181",
  "razaoSocial": "JOAO DA SILVA 12345678909",
  "nomeFantasia": null,
  "situacaoCadastral": "ATIVA",
  "mei": { "optante": true, "dataOpcao": "2021-03-10", "dataExclusao": null },
  "simples": { "optante": true, "dataOpcao": "2021-03-10", "dataExclusao": null },
  "codigoMunicipio": "3550308",
  "municipio": "SAO PAULO",
  "uf": "SP",
  "endereco": {
    "cep": "01310100",
    "logradouro": "AVENIDA PAULISTA",
    "numero": "1000",
    "complemento": null,
    "bairro": "BELA VISTA"
  },
  "email": "joao@exemplo.com",
  "telefone": "11987654321",
  "cnaePrincipal": {
    "codigo": "6201501",
    "descricao": "Desenvolvimento de programas de computador sob encomenda"
  },
  "naturezaJuridica": "Empresário (Individual)",
  "alertas": []
}
```

- **Onboarding:** o usuário digita o CNPJ, o front consulta e preenche `razaoSocial`, `codigoMunicipio`, `email` e `telefone` do `POST /companies`. Deixe todos os campos editáveis: o dado público pode estar desatualizado.
- **Tomador:** no "novo cliente" do formulário de nota ou na tela Clientes, o mesmo endpoint preenche `nome` (= `razaoSocial`) e `email`. Para CPF não há consulta.
- **`alertas`** (`{ code, severity, message, data? }`, mesma forma dos alertas do dashboard) **nunca bloqueiam**. Mostre a `message`:

| code                        | severity | quando                                                           |
| --------------------------- | -------- | ---------------------------------------------------------------- |
| `CNPJ_INACTIVE`             | critical | situação cadastral diferente de ATIVA (`data.situacaoCadastral`) |
| `CNPJ_EXCLUDED_FROM_MEI`    | warning  | foi MEI e saiu (`data.dataExclusao`)                             |
| `CNPJ_NOT_MEI`              | warning  | a base pública não mostra como MEI (pode ser MEI recém-aberta)   |
| `CNPJ_MUNICIPALITY_UNKNOWN` | info     | sem código IBGE: peça para escolher o município na lista         |

- **Erros:** `400` documento inválido (dígito verificador ou caractere fora de `A-Z0-9`), `404` CNPJ desconhecido (inclusive CNPJ alfanumérico que a BrasilAPI ainda não tem) (siga com preenchimento manual), `503` BrasilAPI fora do ar ou lenta (siga com preenchimento manual, sem erro bloqueante), `429` muitas consultas (20 por minuto no CNPJ, 30 no CEP).

**`GET /lookup/cep?cep=`** (com ou sem máscara) → `{ cep, uf, cidade, bairro, logradouro, codigoMunicipio }`, com `codigoMunicipio` no formato IBGE. `400` CEP inválido, `404` CEP inexistente, `503` fora do ar, `429` acima de 30 por minuto.

**`GET /lookup/feriados?ano=2026`** → `{ ano, feriados: [{ data, nome, tipo }] }` com os feriados nacionais (`data` em `YYYY-MM-DD`), para calendário. `400` ano inválido (só 4 dígitos, de 1900 a 2199), `503` fora do ar, `429` acima de 20 por minuto. O vencimento do DAS já vem calculado no alerta, não precisa calcular no front.

**`GET /lookup/municipios?uf=SP`** → `{ uf, municipios: [{ codigo, nome }] }`, para o seletor de município (o `codigo` vai direto no `codigoMunicipio`). `400` UF inválida, `503` fora do ar. Cacheável no front: a lista quase nunca muda.

### 4.8 Códigos de tributação e NBS (tabelas oficiais)

Tabelas oficiais do Portal da NFS-e, versionadas no repo da API: a **lista de serviços nacional** e a **NBS v2.0** (Anexo B v1.01, 22/01/2026) e a **correlação item da LC 116 × NBS** (Anexo VIII v1.02.00, 26/10/2026). Use no autocomplete da tela "Nova nota". Liberadas sem empresa e com trial vencido.

**`GET /tax-codes/services?search=&limit=`** → `[{ codigo, descricao, grupo }]`. `search` com palavras busca na descrição e no `grupo` (item da LC 116), sem ligar para acento e maiúscula, exigindo todas as palavras; `search` só com dígitos e pontos busca pelo começo do código (`17.01` ou `1701`). Sem `search`, lista do começo. `limit` de 1 a 50 (padrão 20). `codigo` no formato `NN.NN.NN`, que vai direto no `codigoTributacao`.

**`GET /tax-codes/services/:codigo`** → `{ codigo, descricao, grupo, nbsSugeridas: [{ codigo, descricao }] }`. `404` com `details.code` `TAX_CODE_NOT_FOUND` se o código não está na lista. As `nbsSugeridas` vêm do Anexo VIII e são **só sugestão**: o portal diz que a correlação é "norteadora". Mostre as sugeridas primeiro, mas deixe buscar qualquer outra.

**`GET /tax-codes/nbs?search=&limit=`** → `[{ codigo, descricao }]`, mesmas regras de busca. `codigo` no formato `N.NNNN.NN.NN`, que vai direto no `codigoNbs`.

Fluxo sugerido: o usuário escolhe o serviço → o front chama `/tax-codes/services/:codigo` → oferece as `nbsSugeridas` (ou a busca livre em `/tax-codes/nbs`). A NBS é opcional na emissão.

## 5. Registro, onboarding e o "gate" por estado

O Keycloak só sabe **quem** a pessoa é. Quem ela é **como MEI** (CNPJ, município, certificado) o app pergunta uma única vez, na tela de onboarding ("complete seu cadastro"). O front decide qual tela mostrar olhando o **estado** devolvido pela API — não existe permissão especial no Keycloak.

```
[Landing] → "Criar conta" → tela do Keycloak (e-mail+senha, `prompt=create`) → token
    → GET /companies/me
         ├─ 404 ───────────────────────→ ONBOARDING (obrigatório; nada mais funciona sem empresa)
         └─ 200 ┬─ hasCertificate=false → DASHBOARD com aviso fixo "cadastre seu certificado"
                │                           (emitir nota fica bloqueado; API responde 422)
                └─ hasCertificate=true  → DASHBOARD, uso pleno
```

Regras:

- **Onboarding em 2 passos**: (1) dados da empresa → `POST /companies` — cria a empresa e **inicia o trial de 30 dias** (o trial conta a partir daqui, não do registro no Keycloak); (2) certificado → `PUT /companies/me/certificate`. O passo 2 **pode ser pulado** ("fazer depois"): o usuário entra no app e cadastra o `.pfx` quando tiver, pelo aviso do dashboard ou pela tela Empresa.
- Enquanto `GET /companies/me` for 404, todas as rotas de nota respondem 404 — o front deve manter o usuário no onboarding.
- Trial vencido (`plan: "TRIAL"` e `trialEndsAt` no passado): bloqueia **criar/alterar** coisas (emitir nota, criar/editar/excluir cliente); consultar, baixar e cancelar continuam. O front mostra "X dias restantes" no dashboard (ou o alerta `TRIAL_ENDING`/`TRIAL_EXPIRED` de `GET /alerts`, seção 4.5) e a tela de planos ao receber `402`.

### 5.1 Política do trial vencido

| Liberado mesmo com trial vencido                                                  | Bloqueado com `402`                                                          |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `GET /companies/me`, `PATCH /companies/me`, `PUT /companies/me/certificate`       | `POST /companies` não é afetado (ainda não tem empresa, o trial nem começou) |
| `GET /invoices`, `GET /invoices/:id`, `/xml`, `/pdf`, `POST /invoices/:id/cancel` | `POST /invoices`                                                             |
| `GET /customers`, `GET /customers/:id`                                            | `POST /customers`, `PATCH /customers/:id`, `DELETE /customers/:id`           |
| `GET /audit-logs`, `GET /alerts`, `GET /health` (público)                         | —                                                                            |
| `GET /lookup/*` (cnpj, cep, municipios, feriados)                                 | —                                                                            |
| `GET /tax-codes/*` (services, nbs)                                                | —                                                                            |

Ou seja: a empresa nunca fica "presa" sem conseguir ver ou baixar o que já emitiu, nem sem poder atualizar seus próprios dados ou trocar o certificado — só não consegue **criar coisas novas** (nota, cliente) nem **alterar/excluir clientes** até assinar um plano.

## 6. Fluxos de tela sugeridos

1. **Landing → Login/Cadastro** (Keycloak hospeda a tela; o front só redireciona).
2. **Onboarding** (primeiro acesso, `GET /companies/me` = 404): passo 1 dados da empresa (`POST /companies`); passo 2 certificado (`PUT .../certificate`, arrastar `.pfx` + senha) com opção "fazer depois".
3. **Dashboard**: total emitido no mês, últimas notas, alerta de certificado (ausente / vence em X dias), atalho "Nova nota".
4. **Nova nota**: formulário dos campos acima, com autocomplete do código de tributação e da NBS (seção 4.8); ao enviar mostra loading ("enviando ao fisco…"), depois sucesso (número, chave, botões PDF/XML) ou o erro 422 com motivo.
5. **Lista de notas**: filtro por status, paginação, ações por linha.
6. **Detalhe da nota**: todos os campos + botões PDF/XML/cancelar (cancelar pede o motivo, mín. 15 caracteres).
7. **Empresa**: editar dados, trocar certificado.

## 7. Ambiente de desenvolvimento

- API: `bun run dev` → `http://localhost:3000/api/v0/health`.
- Keycloak: `http://localhost:8080` (realm `matheo-dev`), admin `http://localhost:8080/admin`.
- Gateway fiscal em modo **fake** (`NFSE_ENV=fake`): emite sem falar com o governo, mas monta e assina o XML de verdade. O PDF é um DANFSe simulado.
- Collection Postman com todos os requests: `docs/collections/matheo-nfse-api.postman_collection.json`.

## 8. Entregue por versão

- **v0.2.0** — trial de 30 dias e tomadores salvos (clientes). `Company.plan`/`trialEndsAt` e o gate `402` na seção 4.1 e na seção 5; `/customers` e o `POST /invoices` com `customerId`/`saveCustomer` na seção 4.3. Spec: `docs/superpowers/specs/2026-09-12-trial-and-customers-design.md`.
- **v0.3.0** — rastreabilidade (`x-request-id` em toda resposta, `requestId` nos erros — seção 3); auditoria/"extrato de ações" (`GET /audit-logs` — seção 4.6); política do trial revista para bloquear também criação/alteração de clientes, não só a emissão (seção 5.1); validação de dígito verificador de CPF/CNPJ, não só formato (400 com mensagem por campo — seção 3); alertas da empresa (`GET /alerts` — seção 4.5). Spec: `docs/superpowers/specs/2026-09-13-audit-trial-guard-alerts-design.md`.
- **v0.5.0** — login sai do Logto e vai para o **Keycloak** (seção 2.1): issuer `http://localhost:8080/realms/matheo-dev`, client `matheo-frontend` (PKCE), `aud` = `matheo-api` via mapper, sem `resource`. Rotas, payloads, erros e paginação não mudam. No OpenAPI, o security scheme muda de nome (`logto` → `keycloak`) e de descrição.
- **v0.6.0** — consultas públicas via BrasilAPI (seção 4.7): `GET /lookup/cnpj` preenche o onboarding e o tomador (com avisos de MEI/situação que não bloqueiam), `GET /lookup/cep` e `GET /lookup/municipios` para o seletor de município com código IBGE.
- **v0.7.0** — lembrete do DAS-MEI em `GET /alerts` (`DAS_DUE_SOON` nos 5 dias antes, `DAS_DUE_TODAY` no dia; seção 4.5), com o vencimento ajustado para dia útil pelos feriados nacionais, e `GET /lookup/feriados?ano=` (seção 4.7).
- **v0.8.0** — **CNPJ alfanumérico** (IN RFB 2.229/2024) em empresa, cliente, tomador da nota e `/lookup/cnpj`: guardado e devolvido em maiúsculas sem máscara, busca por documento sem diferenciar maiúsculas (seção 3). A chave de acesso pode ter letras quando o emitente tem CNPJ alfanumérico.

- **Em `dev` (entra na próxima release)** — códigos de tributação e NBS das tabelas oficiais (seção 4.8): `GET /tax-codes/services`, `GET /tax-codes/services/:codigo` com as NBS sugeridas e `GET /tax-codes/nbs`. Na emissão, `codigoTributacao` passa a precisar existir na lista oficial (antes qualquer `NN.NN.NN` passava) e entra o `codigoNbs` opcional, devolvido também no `Invoice`. Novos 422: `TAX_CODE_NOT_FOUND` e `NBS_CODE_NOT_FOUND`.

## 9. Próximas features (deixar espaço na UI)

- **Serviços salvos** (descrição + código de tributação favoritos).
- Cobrança/planos de verdade (hoje o `402` do trial vencido não tem um checkout associado — ativar plano ainda é manual no banco).
- Múltiplas empresas por usuário / acesso de contador.
