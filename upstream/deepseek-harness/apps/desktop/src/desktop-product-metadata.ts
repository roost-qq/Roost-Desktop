/** Serialization-safe product identity exposed to the application renderer. */

/** The narrow metadata contract shared by Roost product pages. */
export interface RoostDesktopMetadata {
  readonly kind: 'roost'
  readonly desktopManaged: true
  readonly appId: string
  readonly productName: string
  readonly productRelease: string
  /** Bundled DSH core version, read from Electron's application version. */
  readonly dshCoreVersion: string
  readonly updateMode: 'manual'
}

/** Upstream keeps its ordinary composition and product behavior. */
export interface UpstreamDesktopMetadata {
  readonly kind: 'upstream'
  readonly desktopManaged: false
}

export type DesktopProductMetadata = RoostDesktopMetadata | UpstreamDesktopMetadata
