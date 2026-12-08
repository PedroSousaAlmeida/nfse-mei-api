/**
 * Writes the OpenAPI document to docs/openapi.json without starting the HTTP server or touching the database.
 * Usage: bun run openapi:export      (CI fails if the committed file is stale)
 */
import './openapi-env'
import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { SwaggerModule } from '@nestjs/swagger'
import { writeFileSync } from 'node:fs'
import { AppModule } from '../src/app.module'
import { buildOpenApiConfig, configureApp } from '../src/app.setup'

const OUTPUT = 'docs/openapi.json'

async function main() {
  const app = await NestFactory.create(AppModule, { logger: false })
  configureApp(app)
  const document = SwaggerModule.createDocument(app, buildOpenApiConfig())
  writeFileSync(OUTPUT, JSON.stringify(document, null, 2) + '\n')
  console.log(
    `wrote ${OUTPUT} (version ${document.info.version}, ${Object.keys(document.paths).length} paths)`
  )
  await app.close()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
