import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common'
import { LookupService } from '../lookup/lookup.service'
import { dasCycle, saoPauloDate, type DasCycle } from './das-calendar'

export const DAS_CLOCK = Symbol('DAS_CLOCK')

export type CurrentDas = DasCycle & {
  /** `false` quando algum ano de feriados necessário não respondeu (BrasilAPI fora). */
  feriadosConsiderados: boolean
}

/** DAS-MEI em aberto hoje, com os feriados nacionais da BrasilAPI. */
@Injectable()
export class DasService {
  private readonly logger = new Logger(DasService.name)

  constructor(
    private readonly lookup: LookupService,
    @Inject(DAS_CLOCK) private readonly clock: () => Date
  ) {}

  async current(): Promise<CurrentDas> {
    const today = saoPauloDate(this.clock())
    const ano = Number(today.slice(0, 4))
    const holidays = new Set<string>()

    let complete = await this.addHolidays(ano, holidays)
    let cycle = dasCycle(today, holidays)
    // Só o DAS de dezembro vence no ano seguinte (janeiro): aí precisa daquele ano.
    if (Number(cycle.vencimento.slice(0, 4)) > ano) {
      complete = (await this.addHolidays(ano + 1, holidays)) && complete
      cycle = dasCycle(today, holidays)
    }
    return { ...cycle, feriadosConsiderados: complete }
  }

  /** Junta os feriados do ano; `false` se a BrasilAPI não respondeu. */
  private async addHolidays(ano: number, into: Set<string>): Promise<boolean> {
    try {
      const { feriados } = await this.lookup.feriados(ano)
      for (const f of feriados) into.add(f.data)
      return true
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) throw error
      this.logger.warn(`Holidays for ${ano} unavailable; DAS uses what it has`)
      return false
    }
  }
}
