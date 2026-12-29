import { createLegacyClient } from './legacy-client.js'
import {
  createObservableDesktopStatus,
  createProductIntegration,
} from './app/product-runtime.js'
import { createProductViews } from './product/index.js'
import { createDesktopTheme } from './product/desktop-theme.js'
import { createClientServices } from './shared/index.js'

window.__ModuleLoader__.load({
  id: 'dsh-roost',
  factory(require) {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const legacy = createLegacyClient(require)

    function apply(ctx) {
      let integration = null
      const navigationAdapters = Object.freeze({
        selectPanel(panelId) {
          if (integration) return integration.navigation.requestPanel(panelId)
          return legacy.selectRoostPanel(panelId)
        },
        route(route) {
          if (integration) return integration.navigate(route)
          return false
        },
        openDshModelSettings(section = 'models') {
          const bridge = globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__
          if (typeof bridge?.openModelSettings !== 'function') return false
          return bridge.openModelSettings(String(section || 'models'))
        },
        subscribeSettingsClosed(listener) {
          const bridge = globalThis.__ROOST_DSH_NAVIGATION_BRIDGE__
          return bridge?.subscribeSettingsClosed?.(listener) ?? (() => {})
        },
      })
      const baseServices = createClientServices({
        fetch: (...args) => globalThis.fetch(...args),
        navigationAdapters,
      })
      const desktopStatus = createObservableDesktopStatus(baseServices.desktopStatus)
      const desktopMetadata = Object.freeze({
        async read() {
          const desktop = globalThis.dshDesktop
          if (typeof desktop?.productMetadata !== 'function') return null
          try {
            const metadata = await desktop.productMetadata()
            if (
              metadata?.kind !== 'roost'
              || typeof metadata.productRelease !== 'string'
              || typeof metadata.dshCoreVersion !== 'string'
            ) return null
            const productRelease = metadata.productRelease.trim()
            const dshCoreVersion = metadata.dshCoreVersion.trim()
            if (!productRelease || !dshCoreVersion) return null
            return Object.freeze({ productRelease, dshCoreVersion })
          } catch {
            return null
          }
        },
      })
      const desktopTheme = createDesktopTheme(globalThis.dshDesktop?.background)
      const services = Object.freeze({
        desktopTheme,
        ...baseServices,
        desktopStatus,
        desktopMetadata,
        desktopLoginItem: globalThis.dshDesktop?.loginItem,
        dispose() {
          desktopTheme?.dispose()
          if (desktopStatus !== baseServices.desktopStatus) desktopStatus.dispose?.()
          baseServices.dispose?.()
        },
        navigation: Object.freeze({
          ...baseServices.navigation,
          openSessions() {
            const opened = typeof legacy.showConversation === 'function'
              && legacy.showConversation()
            return opened
              ? { kind: 'ok', value: Object.freeze({ via: 'conversation' }) }
              : { kind: 'refused', message: '暂时无法打开会话', field: 'openSessions' }
          },
        }),
      })
      const navigate = (route, options) => integration.navigate(route, options)
      const views = createProductViews({
        React,
        services,
        legacy,
        navigate,
      })
      integration = createProductIntegration({
        React,
        legacy,
        services,
        views,
      })

      const productHandle = integration.apply(ctx)
      ctx.effect(() => () => {
        productHandle?.dispose?.()
        services.dispose?.()
      }, 'dsh-roost: phase 2 product runtime')
      return Object.freeze({
        ...productHandle,
        integration,
        services,
      })
    }

    Object.assign(module.exports, legacy)
    exports.apply = apply
    exports.inject = Object.freeze([
      ...new Set([
        ...(Array.isArray(legacy.inject) ? legacy.inject : []),
        'slots',
        'layout',
      ]),
    ])
    return module.exports
  },
})
