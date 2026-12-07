import { describe, expect, it } from 'vitest'
import { desktopProductMetadata } from '../src/roost/desktop-metadata.ts'
import type { DesktopProduct } from '../src/roost-product.ts'

describe('Roost desktop metadata bridge', () => {
  it('exposes only the managed product identity for Roost', () => {
    const metadata = desktopProductMetadata({
      kind: 'roost',
      appId: 'com.roost.desktop',
      productName: 'Roost Desktop',
      productRelease: '0.2.0-beta.1',
      updateMode: 'manual',
      isDevelopment: false,
      paths: {
        dataRoot: 'C:\\private',
        shell: 'C:\\private\\shell',
      },
      manifest: { token: 'must-not-leak' },
    } as unknown as DesktopProduct, '0.2.3-alpha.3')

    expect(metadata).toEqual({
      kind: 'roost',
      desktopManaged: true,
      appId: 'com.roost.desktop',
      productName: 'Roost Desktop',
      productRelease: '0.2.0-beta.1',
      dshCoreVersion: '0.2.3-alpha.3',
      updateMode: 'manual',
    })
    expect(JSON.stringify(metadata)).not.toMatch(/private|token|manifest|paths/i)
    expect(Object.isFrozen(metadata)).toBe(true)
  })

  it('keeps upstream unmanaged', () => {
    expect(desktopProductMetadata({ kind: 'upstream', manifest: {} }, '0.2.3-alpha.3')).toEqual({
      kind: 'upstream',
      desktopManaged: false,
    })
  })
})
