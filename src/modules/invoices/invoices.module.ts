import { Module } from '@nestjs/common'
import { CompaniesModule } from '../companies/companies.module'
import { CustomersModule } from '../customers/customers.module'
import { NfseModule } from '../nfse/nfse.module'
import { TaxCodesModule } from '../tax-codes/tax-codes.module'
import { InvoicesController } from './invoices.controller'
import { InvoicesService } from './invoices.service'

@Module({
  imports: [CompaniesModule, CustomersModule, NfseModule, TaxCodesModule],
  controllers: [InvoicesController],
  providers: [InvoicesService],
  exports: [InvoicesService],
})
export class InvoicesModule {}
