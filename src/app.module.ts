import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APP_GUARD } from '@nestjs/core'
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler'
import { CommonModule } from './common/common.module'
import { RequestIdMiddleware } from './common/request-id.middleware'
import { validateEnv } from './config/env'
import { AlertsModule } from './modules/alerts/alerts.module'
import { AuditModule } from './modules/audit/audit.module'
import { AuthModule } from './modules/auth/auth.module'
import { LookupModule } from './modules/lookup/lookup.module'
import { JwtAuthGuard } from './modules/auth/jwt-auth.guard'
import { RolesGuard } from './modules/auth/roles.guard'
import { CompaniesModule } from './modules/companies/companies.module'
import { TrialGuard } from './modules/companies/trial.guard'
import { CustomersModule } from './modules/customers/customers.module'
import { HealthModule } from './modules/health/health.module'
import { InvoicesModule } from './modules/invoices/invoices.module'
import { TaxCodesModule } from './modules/tax-codes/tax-codes.module'
import { PrismaModule } from './prisma/prisma.module'

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
    CommonModule,
    PrismaModule,
    HealthModule,
    AuthModule,
    CompaniesModule,
    AuditModule,
    CustomersModule,
    InvoicesModule,
    AlertsModule,
    LookupModule,
    TaxCodesModule,
  ],
  providers: [
    // throttle first so unauthenticated floods are rate-limited before JWKS work
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // @Roles(...) por rota: precisa do request.user posto pelo JwtAuthGuard
    { provide: APP_GUARD, useClass: RolesGuard },
    // trial gate last: needs request.user set by JwtAuthGuard
    { provide: APP_GUARD, useClass: TrialGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('{*path}')
  }
}
