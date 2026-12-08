import { describe, expect, it, mock } from 'bun:test'
import { ServiceUnavailableException } from '@nestjs/common'
import { DasService } from '@/modules/das/das.service'
import type { LookupService } from '@/modules/lookup/lookup.service'

const FERIADOS: Record<number, string[]> = {
  2026: ['2026-11-20', '2026-12-25'],
  2027: ['2027-01-20'],
}

/** Feriados fictícios por ano; os anos em `fora` respondem 503. */
function lookupWith(fora: number[] = []) {
  return mock(async (ano: number) => {
    if (fora.includes(ano)) throw new ServiceUnavailableException()
    return {
      ano,
      feriados: (FERIADOS[ano] ?? []).map((data) => ({
        data,
        nome: 'feriado',
        tipo: 'national',
      })),
    }
  })
}

function build(feriadosMock: ReturnType<typeof mock>, now = new Date()) {
  const lookup = { feriados: feriadosMock }
  return new DasService(lookup as unknown as LookupService, () => now)
}

const anosPedidos = (m: ReturnType<typeof mock>) => m.mock.calls.map((c) => c[0])

describe('DasService', () => {
  it('calcula o DAS em aberto com os feriados nacionais do ano', async () => {
    const feriados = lookupWith()
    const das = build(feriados, new Date('2026-11-17T15:00:00Z'))
    expect(await das.current()).toEqual({
      competencia: '2026-10',
      vencimento: '2026-11-23',
      diasRestantes: 6,
      feriadosConsiderados: true,
    })
    expect(anosPedidos(feriados)).toEqual([2026])
  })

  it('em dezembro, antes de vencer o DAS de novembro, não precisa do ano seguinte', async () => {
    // 18/12: o de novembro vence 21/12; uma falha em 2027 não pode atrapalhar.
    const feriados = lookupWith([2027])
    const das = build(feriados, new Date('2026-12-18T15:00:00Z'))
    expect(await das.current()).toEqual({
      competencia: '2026-11',
      vencimento: '2026-12-21',
      diasRestantes: 3,
      feriadosConsiderados: true,
    })
    expect(anosPedidos(feriados)).toEqual([2026])
  })

  it('depois do vencimento de dezembro, usa os feriados do ano seguinte para o vencimento de janeiro', async () => {
    // 28/12: em aberto o DAS de dezembro, que vence 20/01/2027 — feriado fictício → 21/01
    const feriados = lookupWith()
    const das = build(feriados, new Date('2026-12-28T15:00:00Z'))
    expect(await das.current()).toEqual({
      competencia: '2026-12',
      vencimento: '2027-01-21',
      diasRestantes: 24,
      feriadosConsiderados: true,
    })
    expect(anosPedidos(feriados)).toEqual([2026, 2027])
  })

  it('ano seguinte indisponível: mantém os feriados do ano corrente e avisa', async () => {
    const das = build(lookupWith([2027]), new Date('2026-12-28T15:00:00Z'))
    expect(await das.current()).toEqual({
      competencia: '2026-12',
      vencimento: '2027-01-20',
      diasRestantes: 23,
      feriadosConsiderados: false,
    })
  })

  it('BrasilAPI fora do ar: calcula só com fim de semana e avisa que não considerou feriados', async () => {
    const das = build(lookupWith([2026]), new Date('2026-11-17T15:00:00Z'))
    expect(await das.current()).toEqual({
      competencia: '2026-10',
      vencimento: '2026-11-20',
      diasRestantes: 3,
      feriadosConsiderados: false,
    })
  })

  it('erro inesperado não é engolido', async () => {
    const das = build(
      mock(async () => {
        throw new TypeError('bug')
      }),
      new Date('2026-11-17T15:00:00Z')
    )
    await expect(das.current()).rejects.toBeInstanceOf(TypeError)
  })
})
