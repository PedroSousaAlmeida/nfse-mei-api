import { Module } from '@nestjs/common'
import { CompaniesModule } from '../companies/companies.module'
import { DasModule } from '../das/das.module'
import { InvoicesModule } from '../invoices/invoices.module'
import { AlertsController } from './alerts.controller'
import { AlertsService } from './alerts.service'

@Module({
  imports: [CompaniesModule, InvoicesModule, DasModule],
  controllers: [AlertsController],
  providers: [AlertsService],
})
export class AlertsModule {}
