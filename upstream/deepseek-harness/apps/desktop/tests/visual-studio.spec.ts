import { describe, expect, it } from 'vitest'
import { findVisualStudio, findVisualStudioSync } from '../scripts/visual-studio.mjs'

const x64 = 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64'
const arm64 = 'Microsoft.VisualStudio.Component.VC.Tools.ARM64'

describe.each(['preflight', 'native'] as const)('Visual Studio discovery for %s', (mode) => {
  const component = mode === 'native' ? arm64 : x64
  const stable = ['-latest', '-products', '*', '-requires', component, '-property', 'installationPath']
  async function locate(query: (args: string[]) => string) {
    return mode === 'native' ? findVisualStudioSync(component, query) : findVisualStudio(async args => query(args))
  }

  it.each([
    { first: 'Release', second: 'Insiders', expected: 'Release', calls: 1 },
    { first: '  ', second: 'Insiders', expected: 'Insiders', calls: 2 },
    { first: '', second: '', expected: '', calls: 2 },
  ])('selects "$expected" in $calls queries', async ({ first, second, expected, calls }) => {
    const queries: string[][] = []
    const found = await locate((args) => {
      queries.push(args)
      return (args.includes('-prerelease') ? second : first) + '\r\n'
    })
    expect(found).toBe(expected)
    expect(queries).toEqual([stable, [...stable, '-prerelease']].slice(0, calls))
  })

  it.each([1, 2])('stops on a failed query at attempt %i', async (attempt) => {
    let calls = 0
    await expect(locate(() => {
      if (++calls === attempt) throw new Error('vswhere failed')
      return ''
    })).rejects.toThrow('vswhere failed')
    expect(calls).toBe(attempt)
  })
})
