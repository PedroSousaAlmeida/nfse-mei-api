/**
 * Calendário do DAS-MEI. A guia de uma competência (mês) vence no dia 20 do mês
 * seguinte; se o dia 20 não for dia útil (fim de semana ou feriado nacional),
 * vence no primeiro dia útil seguinte. Datas como `YYYY-MM-DD`, sem hora.
 * Prorrogações excepcionais do Comitê Gestor do Simples não entram aqui.
 */

export interface Competencia {
  ano: number
  /** 1 a 12 */
  mes: number
}

export interface DasCycle {
  /** `YYYY-MM` */
  competencia: string
  /** `YYYY-MM-DD` */
  vencimento: string
  /** Dias corridos de hoje até o vencimento (0 = vence hoje). */
  diasRestantes: number
}

const DAY = 24 * 3600 * 1000
const DUE_DAY = 20

const iso = (d: Date) => d.toISOString().slice(0, 10)
const utc = (ano: number, mes: number, dia: number) =>
  new Date(Date.UTC(ano, mes - 1, dia))
const parse = (date: string) => new Date(`${date}T00:00:00Z`)

function isBusinessDay(date: Date, holidays: ReadonlySet<string>): boolean {
  const weekday = date.getUTCDay()
  return weekday !== 0 && weekday !== 6 && !holidays.has(iso(date))
}

/** Vencimento do DAS da competência, já ajustado para dia útil. */
export function dasDueDate(
  competencia: Competencia,
  holidays: ReadonlySet<string>
): string {
  // Date.UTC normaliza o mês 13 para janeiro do ano seguinte.
  let due = utc(competencia.ano, competencia.mes + 1, DUE_DAY)
  while (!isBusinessDay(due, holidays)) due = new Date(due.getTime() + DAY)
  return iso(due)
}

function previous(c: Competencia): Competencia {
  return c.mes === 1 ?
      { ano: c.ano - 1, mes: 12 }
    : { ano: c.ano, mes: c.mes - 1 }
}

const label = (c: Competencia) => `${c.ano}-${String(c.mes).padStart(2, '0')}`

/**
 * O DAS em aberto em `today`: o da competência anterior até ele vencer; depois
 * do vencimento, o da competência do mês corrente.
 */
export function dasCycle(today: string, holidays: ReadonlySet<string>): DasCycle {
  const [ano, mes] = today.split('-').map(Number)
  const corrente: Competencia = { ano, mes }
  const anterior = previous(corrente)
  const todayDate = parse(today)

  const vencimentoAnterior = dasDueDate(anterior, holidays)
  const competencia = parse(vencimentoAnterior) >= todayDate ? anterior : corrente
  const vencimento =
    competencia === anterior ? vencimentoAnterior : dasDueDate(corrente, holidays)

  return {
    competencia: label(competencia),
    vencimento,
    diasRestantes: Math.round(
      (parse(vencimento).getTime() - todayDate.getTime()) / DAY
    ),
  }
}

/** Data de hoje em `YYYY-MM-DD` no fuso de São Paulo (calendário fiscal). */
export function saoPauloDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}
