import { describe, expect, it } from 'bun:test'
import { dasCycle, dasDueDate, saoPauloDate } from '@/modules/das/das-calendar'

const feriados2026 = new Set([
  '2026-02-16',
  '2026-02-17',
  '2026-04-03',
  '2026-04-21',
  '2026-11-20',
  '2026-12-25',
])

describe('dasDueDate', () => {
  it('vence no dia 20 do mês seguinte à competência quando é dia útil', () => {
    // competência março/2026 → 20/04/2026 (segunda)
    expect(dasDueDate({ ano: 2026, mes: 3 }, feriados2026)).toBe('2026-04-20')
  })

  it('dia 20 no fim de semana passa para a segunda', () => {
    // competência maio/2026 → 20/06/2026 é sábado → 22/06
    expect(dasDueDate({ ano: 2026, mes: 5 }, feriados2026)).toBe('2026-06-22')
    // competência agosto/2025 → 20/09/2025 é sábado → 22/09
    expect(dasDueDate({ ano: 2025, mes: 8 }, new Set())).toBe('2025-09-22')
  })

  it('dia 20 em feriado nacional passa para o próximo dia útil', () => {
    // competência outubro/2026 → 20/11/2026 (Consciência Negra, sexta) → 23/11
    expect(dasDueDate({ ano: 2026, mes: 10 }, feriados2026)).toBe('2026-11-23')
  })

  it('competência de dezembro vence em janeiro do ano seguinte', () => {
    // 20/01/2027 é quarta
    expect(dasDueDate({ ano: 2026, mes: 12 }, new Set())).toBe('2027-01-20')
  })

  it('sem a lista de feriados, só o fim de semana é considerado', () => {
    expect(dasDueDate({ ano: 2026, mes: 10 }, new Set())).toBe('2026-11-20')
  })
})

describe('dasCycle', () => {
  it('no mês corrente, o DAS em aberto é o da competência anterior', () => {
    expect(dasCycle('2026-11-17', feriados2026)).toEqual({
      competencia: '2026-10',
      vencimento: '2026-11-23',
      diasRestantes: 6,
    })
  })

  it('no dia do vencimento faltam 0 dias', () => {
    expect(dasCycle('2026-11-23', feriados2026).diasRestantes).toBe(0)
  })

  it('depois do vencimento passa a valer o DAS do mês corrente', () => {
    // 28/11/2026: o de outubro já venceu (23/11); o de novembro vence 21/12 (20 é domingo)
    expect(dasCycle('2026-11-28', feriados2026)).toEqual({
      competencia: '2026-11',
      vencimento: '2026-12-21',
      diasRestantes: 23,
    })
  })

  it('virada de ano: em janeiro o DAS em aberto é o de dezembro', () => {
    expect(dasCycle('2027-01-05', new Set())).toEqual({
      competencia: '2026-12',
      vencimento: '2027-01-20',
      diasRestantes: 15,
    })
  })
})

describe('saoPauloDate', () => {
  it('usa o fuso de São Paulo para decidir o dia', () => {
    // 02:00 UTC de 21/11 ainda é 20/11 em São Paulo (UTC-3)
    expect(saoPauloDate(new Date('2026-11-21T02:00:00Z'))).toBe('2026-11-20')
    expect(saoPauloDate(new Date('2026-11-21T03:00:00Z'))).toBe('2026-11-21')
  })
})
