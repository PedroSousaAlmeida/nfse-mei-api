import { Module } from '@nestjs/common'
import { BrasilApiClient, LOOKUP_FETCH } from './brasil-api.client'
import { LookupController } from './lookup.controller'
import { LOOKUP_CLOCK, LookupService } from './lookup.service'

@Module({
  controllers: [LookupController],
  providers: [
    BrasilApiClient,
    LookupService,
    { provide: LOOKUP_FETCH, useValue: fetch },
    { provide: LOOKUP_CLOCK, useValue: () => Date.now() },
  ],
  exports: [LookupService],
})
export class LookupModule {}
