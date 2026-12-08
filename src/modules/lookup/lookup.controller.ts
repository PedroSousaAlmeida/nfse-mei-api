import { Controller, Get, Query } from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { ApiCommonErrors } from '../../common/openapi/common-responses'
import { ErrorResponse } from '../../common/openapi/error.response'
import { AllowExpiredTrial } from '../companies/allow-expired-trial.decorator'
import {
  CepLookupQueryDto,
  CnpjLookupQueryDto,
  FeriadosQueryDto,
  MunicipiosQueryDto,
} from './dto/lookup-query.dto'
import {
  CepLookupResponseModel,
  CnpjLookupResponseModel,
  FeriadosResponseModel,
  MunicipiosResponseModel,
} from './dto/lookup.response'
import { LookupService } from './lookup.service'

const unavailable = ApiServiceUnavailableResponse({
  type: ErrorResponse,
  description:
    'BrasilAPI fora do ar ou lenta: o front deve liberar o preenchimento manual',
})

/**
 * Consultas públicas (BrasilAPI) para preencher formulários. O documento vai na
 * query string, que o access log descarta, para não gravar CNPJ em log.
 * Liberado sem empresa (onboarding) e com trial vencido: só lê dado público.
 */
@ApiTags('lookup')
@ApiBearerAuth('keycloak')
@ApiCommonErrors()
@AllowExpiredTrial()
@Controller('lookup')
export class LookupController {
  constructor(private readonly lookup: LookupService) {}

  @Get('cnpj')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Dados públicos de um CNPJ, para preencher o onboarding ou o tomador',
  })
  @ApiOkResponse({ type: CnpjLookupResponseModel })
  @unavailable
  cnpj(@Query() query: CnpjLookupQueryDto) {
    return this.lookup.cnpj(query.cnpj)
  }

  @Get('cep')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Endereço e código IBGE da cidade a partir do CEP' })
  @ApiOkResponse({ type: CepLookupResponseModel })
  @unavailable
  cep(@Query() query: CepLookupQueryDto) {
    return this.lookup.cep(query.cep)
  }

  @Get('municipios')
  @ApiOperation({ summary: 'Municípios da UF com o código IBGE (7 dígitos)' })
  @ApiOkResponse({ type: MunicipiosResponseModel })
  @unavailable
  municipios(@Query() query: MunicipiosQueryDto) {
    return this.lookup.municipios(query.uf)
  }

  @Get('feriados')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Feriados nacionais do ano (para calendário e vencimentos)',
  })
  @ApiOkResponse({ type: FeriadosResponseModel })
  @unavailable
  feriados(@Query() query: FeriadosQueryDto) {
    return this.lookup.feriados(query.ano)
  }
}
