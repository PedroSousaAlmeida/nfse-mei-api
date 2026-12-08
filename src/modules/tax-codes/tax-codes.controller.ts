import { Controller, Get, Param, Query } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger'
import { ApiCommonErrors } from '../../common/openapi/common-responses'
import { ErrorResponse } from '../../common/openapi/error.response'
import { AllowExpiredTrial } from '../companies/allow-expired-trial.decorator'
import { TaxCodesSearchQueryDto } from './dto/tax-codes-query.dto'
import {
  NbsModel,
  TaxServiceDetailModel,
  TaxServiceModel,
} from './dto/tax-codes.response'
import { TaxCodesService } from './tax-codes.service'

/**
 * Tabelas oficiais da NFS-e (Anexo B e Anexo VIII) para o autocomplete da
 * emissão. Liberado sem empresa e com trial vencido: só lê dado público.
 */
@ApiTags('tax-codes')
@ApiBearerAuth('keycloak')
@ApiCommonErrors()
@AllowExpiredTrial()
@Controller('tax-codes')
export class TaxCodesController {
  constructor(private readonly taxCodes: TaxCodesService) {}

  @Get('services')
  @ApiOperation({
    summary:
      'Busca na lista de serviços nacional (código de tributação, cTribNac)',
  })
  @ApiOkResponse({ type: [TaxServiceModel] })
  services(@Query() query: TaxCodesSearchQueryDto) {
    return this.taxCodes.searchServices(query.search, query.limit)
  }

  @Get('services/:codigo')
  @ApiOperation({
    summary: 'Um código de tributação e as NBS sugeridas para ele',
  })
  @ApiOkResponse({ type: TaxServiceDetailModel })
  @ApiNotFoundResponse({
    type: ErrorResponse,
    description: 'Código fora da lista oficial (details.code TAX_CODE_NOT_FOUND)',
  })
  service(@Param('codigo') codigo: string) {
    return this.taxCodes.findService(codigo)
  }

  @Get('nbs')
  @ApiOperation({ summary: 'Busca na NBS v2.0 (cNBS, 9 dígitos)' })
  @ApiOkResponse({ type: [NbsModel] })
  nbs(@Query() query: TaxCodesSearchQueryDto) {
    return this.taxCodes.searchNbs(query.search, query.limit)
  }
}
