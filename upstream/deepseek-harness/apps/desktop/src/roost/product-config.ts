/** Fixed Roost Desktop product identity and product-level behavior. */

/** The only supported update mode for the product release. */
export type UpdateMode = 'manual'

/** Product identity, path, version, update, and integration policy. */
export interface ProductConfig {
  readonly identity: {
    readonly productName: 'Roost Desktop'
    readonly executableName: 'Roost Desktop'
    readonly appId: string
  }
  readonly paths: {
    readonly localAppDataDirectoryName: 'RoostDesktop'
  }
  readonly versions: {
    readonly productReleaseField: 'release.version'
    readonly dshCoreField: 'components.dsh-core.version'
    readonly independent: true
  }
  readonly updates: {
    readonly mode: UpdateMode
    readonly automatic: false
    readonly serviceUrl: null
  }
  readonly systemIntegration: {
    readonly registerGlobalProtocolHandlers: false
    readonly registerDshCommandOnPath: false
    readonly modifySystemPath: false
  }
  readonly startup: {
    readonly launchAtLoginByDefault: false
  }
}

/** The immutable Roost Desktop product configuration. */
export const PRODUCT_CONFIG = Object.freeze({
  identity: Object.freeze({
    productName: 'Roost Desktop',
    executableName: 'Roost Desktop',
    appId: 'com.roost.desktop',
  }),
  paths: Object.freeze({
    localAppDataDirectoryName: 'RoostDesktop',
  }),
  versions: Object.freeze({
    productReleaseField: 'release.version',
    dshCoreField: 'components.dsh-core.version',
    independent: true,
  }),
  updates: Object.freeze({
    mode: 'manual',
    automatic: false,
    serviceUrl: null,
  }),
  systemIntegration: Object.freeze({
    registerGlobalProtocolHandlers: false,
    registerDshCommandOnPath: false,
    modifySystemPath: false,
  }),
  startup: Object.freeze({
    launchAtLoginByDefault: false,
  }),
} satisfies ProductConfig)
