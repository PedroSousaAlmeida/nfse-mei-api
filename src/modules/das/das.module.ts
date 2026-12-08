import { Module } from '@nestjs/common'
import { LookupModule } from '../lookup/lookup.module'
import { DAS_CLOCK, DasService } from './das.service'

@Module({
  imports: [LookupModule],
  providers: [DasService, { provide: DAS_CLOCK, useValue: () => new Date() }],
  exports: [DasService],
})
export class DasModule {}
