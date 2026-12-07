/** Serialization-safe product identity exposed to the application renderer. */

import type { DesktopProductMetadata } from '../desktop-product-metadata.ts'
import type { DesktopProduct } from '../roost-product.ts'

export type { DesktopProductMetadata, RoostDesktopMetadata, UpstreamDesktopMetadata } from '../desktop-product-metadata.ts'

/**
 * Project the selected desktop product onto renderer-safe metadata.
 * Paths, manifests, lifecycle controls, credentials, and update services are
 * intentionally absent.
 * @param product - Selected Desktop product.
 * @param dshCoreVersion - Installed DSH core version read from Electron's application version.
 * @returns Frozen renderer-safe metadata for the selected product.
 */
export function desktopProductMetadata(product: DesktopProduct, dshCoreVersion: string): DesktopProductMetadata {
  if (product.kind !== 'roost') return Object.freeze({ kind: 'upstream', desktopManaged: false })
  return Object.freeze({
    kind: 'roost',
    desktopManaged: true,
    appId: product.appId,
    productName: product.productName,
    productRelease: product.productRelease,
    dshCoreVersion,
    updateMode: product.updateMode,
  })
}
