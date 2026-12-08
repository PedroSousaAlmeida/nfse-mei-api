import { Injectable, Logger } from '@nestjs/common'
import { CompaniesService } from '../companies/companies.service'
import { DasService, type CurrentDas } from '../das/das.service'
import { InvoicesService } from '../invoices/invoices.service'

export type AlertSeverity = 'info' | 'warning' | 'critical'
export interface Alert {
  code:
    | 'CERTIFICATE_MISSING'
    | 'CERTIFICATE_EXPIRED'
    | 'CERTIFICATE_EXPIRING'
    | 'TRIAL_EXPIRED'
    | 'TRIAL_ENDING'
    | 'INVOICES_PENDING'
    | 'DAS_DUE_SOON'
    | 'DAS_DUE_TODAY'
  severity: AlertSeverity
  message: string
  data?: Record<string, unknown>
}

export const CERTIFICATE_EXPIRING_DAYS = 30
export const TRIAL_ENDING_DAYS = 5
export const PENDING_STALE_MINUTES = 10
export const DAS_DUE_SOON_DAYS = 5
const ORDER: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 }
const DAY = 24 * 3600 * 1000

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name)

  constructor(
    private readonly companies: CompaniesService,
    private readonly invoices: InvoicesService,
    private readonly das: DasService
  ) {}

  async forUser(userId: string): Promise<{ alerts: Alert[] }> {
    const company = await this.companies.findMine(userId)
    const now = Date.now()
    const alerts: Alert[] = []

    if (!company.hasCertificate) {
      alerts.push({
        code: 'CERTIFICATE_MISSING',
        severity: 'warning',
        message: 'Cadastre o certificado digital A1 para emitir notas.',
      })
    } else if (company.certificateExpiry) {
      const msLeft = company.certificateExpiry.getTime() - now
      if (msLeft < 0) {
        alerts.push({
          code: 'CERTIFICATE_EXPIRED',
          severity: 'critical',
          message:
            'Seu certificado digital venceu. Envie um novo para voltar a emitir.',
          data: { expiredAt: company.certificateExpiry },
        })
      } else if (msLeft <= CERTIFICATE_EXPIRING_DAYS * DAY) {
        const daysLeft = Math.max(1, Math.ceil(msLeft / DAY))
        alerts.push({
          code: 'CERTIFICATE_EXPIRING',
          severity: 'warning',
          message: `Seu certificado digital vence em ${daysLeft} dia(s).`,
          data: { expiresAt: company.certificateExpiry, daysLeft },
        })
      }
    }

    if (this.companies.isTrialExpired(company)) {
      alerts.push({
        code: 'TRIAL_EXPIRED',
        severity: 'critical',
        message:
          'Seu período de teste terminou. Escolha um plano para continuar emitindo.',
        data: { trialEndsAt: company.trialEndsAt },
      })
    } else if (company.plan === 'TRIAL') {
      const msLeft = company.trialEndsAt.getTime() - now
      if (msLeft <= TRIAL_ENDING_DAYS * DAY) {
        const daysLeft = Math.max(1, Math.ceil(msLeft / DAY))
        alerts.push({
          code: 'TRIAL_ENDING',
          severity: 'warning',
          message: `Seu período de teste termina em ${daysLeft} dia(s).`,
          data: { trialEndsAt: company.trialEndsAt, daysLeft },
        })
      }
    }

    const pending = await this.invoices.countStalePending(
      userId,
      PENDING_STALE_MINUTES
    )
    if (pending > 0) {
      alerts.push({
        code: 'INVOICES_PENDING',
        severity: 'warning',
        message: `${pending} nota(s) aguardando confirmação do fisco há mais de ${PENDING_STALE_MINUTES} minutos.`,
        data: { count: pending },
      })
    }

    const dasAlert = await this.dasAlert()
    if (dasAlert) alerts.push(dasAlert)

    alerts.sort((a, b) => ORDER[a.severity] - ORDER[b.severity])
    return { alerts }
  }

  /** Lembrete do DAS-MEI; uma falha aqui nunca derruba os outros alertas. */
  private async dasAlert(): Promise<Alert | undefined> {
    let das: CurrentDas
    try {
      das = await this.das.current()
    } catch (error) {
      this.logger.warn(
        `DAS reminder skipped: ${error instanceof Error ? error.message : String(error)}`
      )
      return undefined
    }
    if (das.diasRestantes > DAS_DUE_SOON_DAYS || das.diasRestantes < 0) return
    const competencia = competenciaLabel(das.competencia)
    const vencimento = brDate(das.vencimento)
    const quando =
      das.diasRestantes === 0 ?
        `vence hoje (${vencimento})`
      : `vence em ${vencimento} (em ${das.diasRestantes} dia${das.diasRestantes === 1 ? '' : 's'})`
    const ressalva =
      das.feriadosConsiderados ? '' : (
        ' Não foi possível conferir os feriados: se essa data for feriado, o vencimento passa para o próximo dia útil.'
      )
    return {
      code: das.diasRestantes === 0 ? 'DAS_DUE_TODAY' : 'DAS_DUE_SOON',
      severity: das.diasRestantes === 0 ? 'critical' : 'warning',
      message: `O DAS de ${competencia} ${quando}. Pague pelo PGMEI ou pelo app MEI.${ressalva}`,
      data: { ...das },
    }
  }
}

const MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]

/** `2026-10` → `outubro/2026` */
function competenciaLabel(competencia: string): string {
  const [ano, mes] = competencia.split('-').map(Number)
  return `${MESES[mes - 1]}/${ano}`
}

/** `2026-11-23` → `23/11/2026` */
function brDate(date: string): string {
  const [ano, mes, dia] = date.split('-')
  return `${dia}/${mes}/${ano}`
}
