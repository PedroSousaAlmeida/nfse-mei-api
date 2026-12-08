import { Module } from '@nestjs/common'
import tables from './data/tax-tables.json'
import { TaxCodesController } from './tax-codes.controller'
import { TaxCodesService } from './tax-codes.service'
import { TAX_TABLES } from './tax-tables'

@Module({
  controllers: [TaxCodesController],
  providers: [TaxCodesService, { provide: TAX_TABLES, useValue: tables }],
  exports: [TaxCodesService],
})
export class TaxCodesModule {}
