import { describe, expect, it } from 'bun:test'
import { TtlCache } from '@/modules/lookup/ttl-cache'

describe('TtlCache', () => {
  it('cheio, descarta o item mais antigo para caber o novo', () => {
    const cache = new TtlCache<string>(2, () => 0)
    cache.set('a', 'A', 1000)
    cache.set('b', 'B', 1000)
    cache.set('c', 'C', 1000)
    expect(cache.get('a')).toBeUndefined()
    expect(cache.get('b')).toBe('B')
    expect(cache.get('c')).toBe('C')
  })

  it('regravar uma chave não descarta outra e renova a validade', () => {
    let now = 0
    const cache = new TtlCache<string>(2, () => now)
    cache.set('a', 'A', 100)
    cache.set('b', 'B', 100)
    now = 90
    cache.set('a', 'A2', 100)
    expect(cache.get('b')).toBe('B')
    now = 150
    expect(cache.get('a')).toBe('A2')
    expect(cache.get('b')).toBeUndefined()
  })

  it('guarda null (resultado "não existe") diferente de ausência', () => {
    const cache = new TtlCache<string | null>(10, () => 0)
    cache.set('x', null, 100)
    expect(cache.get('x')).toBeNull()
    expect(cache.get('y')).toBeUndefined()
  })

  it('cheio, descarta primeiro os itens vencidos antes de expulsar um válido', () => {
    let now = 0
    const cache = new TtlCache<string>(3, () => now)
    cache.set('valido', 'V', 10_000)
    cache.set('curto1', 'x', 10)
    cache.set('curto2', 'y', 10)
    now = 100
    cache.set('novo', 'N', 10_000)
    expect(cache.get('valido')).toBe('V')
    expect(cache.get('novo')).toBe('N')
  })

  it('não aceita limite menor que 1', () => {
    expect(() => new TtlCache<string>(0, () => 0)).toThrow()
  })
})
