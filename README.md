# NFS-e MEI API

[![CI](https://github.com/PedroSousaAlmeida/nfse-mei-api/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/PedroSousaAlmeida/nfse-mei-api/actions/workflows/ci.yml)
[![Gitleaks](https://github.com/PedroSousaAlmeida/nfse-mei-api/actions/workflows/gitleaks.yml/badge.svg?branch=dev)](https://github.com/PedroSousaAlmeida/nfse-mei-api/actions/workflows/gitleaks.yml)
![version](https://img.shields.io/github/package-json/v/PedroSousaAlmeida/nfse-mei-api/dev?label=version)
![coverage gate](https://img.shields.io/badge/coverage%20gate-80%25-brightgreen)

Backend that lets Brazilian micro-entrepreneurs (**MEI**) issue official **service invoices (NFS-e)** through Brazil's national NFS-e API. Since September 2023 every MEI must issue invoices through this national system, and the government portal is hard to use. This API wraps it in a simple, multi-company REST interface.

> 🇧🇷 Detailed development guide in Portuguese: [docs/README.pt-BR.md](docs/README.pt-BR.md)

## What it does

- **Issues, cancels and downloads invoices** (XML and PDF/DANFSe) through the national API, using the company's **A1 digital certificate** for mutual TLS and XML signing.
- **Stores certificates safely:** the `.pfx` is encrypted at rest with **AES-256-GCM**. Passwords and private keys never reach logs or audit records.
- **Validates before calling the government:**
  - CPF and CNPJ check digits, including the new **alphanumeric CNPJ** (in force since July 2026);
  - service and NBS codes against the official tables. A weekly GitHub Actions job checks the government portal for new versions and opens an issue.
- **Business rules for a SaaS:** 30-day trial with a `402` guard on write routes, saved customers, alerts (certificate expiring, invoices stuck in processing, the monthly **DAS-MEI** tax due date with national holidays), and an append-only **audit log**.
- **Public data lookups** (CNPJ, ZIP code, cities, holidays) through BrasilAPI, with in-memory cache, timeouts and rate limits.

## Architecture

```mermaid
flowchart LR
    FE[Web app / Postman] -->|OIDC access token| API

    subgraph API[NestJS API · Bun]
        direction TB
        INV[Invoices] --> GW{{NfseGateway}}
        GW --> FAKE[FakeNfseGateway<br/>local + tests]
        GW --> NAT[NationalNfseGateway]
        CO[Companies / Certificates] --> VAULT[Certificate vault<br/>AES-256-GCM]
        ALR[Alerts / DAS] --> LK[Lookup]
        AUD[Audit log]
    end

    API --> DB[(PostgreSQL<br/>Prisma)]
    API -. JWKS .-> KC[Keycloak]
    NAT -->|mTLS + signed DPS XML<br/>gzip + base64| SEFIN[National NFS-e API<br/>SEFIN / ADN]
    LK --> BR[BrasilAPI]
```

**Key decisions**

| Decision                                                                  | Why                                                                                                                                             |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `NfseGateway` interface with a **fake** and a **national** implementation | The whole flow runs and is tested locally without a real ICP-Brasil certificate. Switching is one env var (`NFSE_ENV`).                         |
| Modular monolith (NestJS modules)                                         | One small team and one product: separate services would add operations cost with no benefit yet. Module boundaries keep a later split possible. |
| Keycloak (OIDC) and the API only validates tokens                         | No password handling in the API. Signature, `iss`, `aud` and `typ` are checked against the realm JWKS.                                          |
| Request ID + structured JSON logs (pino) + audit table                    | Every response carries `x-request-id`, and the same ID shows up in logs and audit rows, so a support ticket can be traced end to end.           |
| OpenAPI document versioned in the repo                                    | Frontend clients are generated from it, and CI fails if it is out of date.                                                                      |

## Tech stack

- **Runtime:** Bun · TypeScript · NestJS 11
- **Data:** PostgreSQL · Prisma
- **Auth:** Keycloak (OIDC, PKCE)
- **XML / crypto:** xml-crypto · node-forge · AES-256-GCM
- **Quality:** bun test · oxlint · Prettier · tsc · Gitleaks · Dependabot
- **Delivery:** Docker · GitHub Actions (CI, release candidates, releases)

## Run locally

```bash
cp .env.example .env
# set CERT_ENCRYPTION_KEY to: bun -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
docker compose up -d postgres keycloak
bun install
bun run prisma:migrate
bun run dev                     # http://localhost:3000/api/v0/health
```

- **Swagger UI:** http://localhost:3000/api/v0/docs
- **Dev login** (local Keycloak only): `dev@matheo.local` / `matheo-dev`
- **No Docker?** `bun run keycloak:start` runs Keycloak natively. See the [Portuguese guide](docs/README.pt-BR.md).

`NFSE_ENV=fake` is the default, so you can issue invoices end to end without a real certificate. A self-signed test certificate can be generated with `bun run scripts/dev-certificate.ts dev-cert.pfx dev-password`.

## Tests and quality

```bash
bun test                 # unit tests (test/ mirrors src/)
bun run test:coverage    # unit tests + 80% line/function gate per file
bun run test:e2e         # end-to-end against a real PostgreSQL with the fake gateway
bun run lint             # oxlint (`any` is an error)
bun run typecheck
```

On every pull request, CI runs:

- dependency audit, lint, format check and typecheck;
- unit tests with the coverage gate;
- e2e tests against PostgreSQL;
- OpenAPI/version checks;
- a Docker image build with a `/health` smoke test.

Gitleaks scans every push and pull request on `dev`, `qas` and `main`.

## Delivery flow

`feature/*` → `dev` → `qas` → `main`, always through pull requests, with [SemVer](https://semver.org):

- **Push to `qas`:** creates a release candidate tag (`vX.Y.Z-rc.N`).
- **Push to `main`:** creates the official release.

Third-party actions are pinned by SHA.

## API overview

All routes live under `/api/v0`:

| Area      | Routes                                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| Company   | `POST /companies`, `GET/PATCH /companies/me`, `PUT /companies/me/certificate`                                     |
| Invoices  | `POST /invoices`, `GET /invoices`, `GET /invoices/:id`, `/:id/xml`, `/:id/pdf`, `POST /:id/cancel`                |
| Customers | CRUD on `/customers`                                                                                              |
| Support   | `GET /alerts`, `GET /audit-logs`, `GET /lookup/{cnpj,cep,municipios,feriados}`, `GET /tax-codes/*`, `GET /health` |

The full contract is in [`docs/openapi.json`](docs/openapi.json), and a Postman collection is in [`docs/collections`](docs/collections).

## Status

Alpha (`0.x`). The whole flow works against the fake gateway. Validation against the national **pre-production** environment is pending an ICP-Brasil certificate.

---

<sub>Built with love for my son, Matheo. 💙</sub>
