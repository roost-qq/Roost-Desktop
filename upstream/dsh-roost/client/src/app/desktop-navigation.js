import {
  PRODUCT_PANEL_ID_LIST,
  PRODUCT_PANEL_ITEMS,
} from './product-routes.js'
import { glyph } from '../product/artwork.js'

const activeInstallations = new WeakMap()

const disposeRegistration = (registration) => {
  if (typeof registration === 'function') registration()
  else registration?.dispose?.()
}

export function installProductPanels({
  React,
  slots,
  legacy,
  createPanelView,
  footerStatuses = [],
  desktopManaged,
}) {
  if (desktopManaged !== true || !slots || typeof createPanelView !== 'function') {
    return Object.freeze({ ids: PRODUCT_PANEL_ID_LIST, installed: false, dispose() {} })
  }

  const existing = activeInstallations.get(slots)
  if (existing) return existing

  const fallback = typeof legacy?.RoostIcon === 'function' ? legacy.RoostIcon : () => null
  const registrations = []

  for (const item of PRODUCT_PANEL_ITEMS) {
    const icon = React?.createElement
      ? ({ size = 16 } = {}) => glyph(React.createElement, item.section, size)
      : fallback
    registrations.push(slots.inject('main', () => slots.register(
      { name: 'main', key: item.id },
      createPanelView(item),
    )))
    registrations.push(slots.inject('sidebar.panellist', () => slots.register(
      {
        name: 'sidebar.panellist',
        id: item.id,
        order: item.order,
        label: () => item.label,
      },
      icon,
    )))
  }
  for (const item of footerStatuses) {
    if (!item?.id || typeof item.component !== 'function') continue
    registrations.push(slots.inject('sidebar.footer.status', () => slots.register(
      {
        name: 'sidebar.footer.status',
        id: item.id,
        order: item.order,
      },
      item.component,
    )))
  }

  let disposed = false
  const installation = Object.freeze({
    ids: PRODUCT_PANEL_ID_LIST,
    installed: true,
    dispose() {
      if (disposed) return
      disposed = true
      activeInstallations.delete(slots)
      for (const registration of registrations.reverse()) {
        disposeRegistration(registration)
      }
    },
  })
  activeInstallations.set(slots, installation)
  return installation
}

export function disposeProductPanels(slots) {
  activeInstallations.get(slots)?.dispose()
}
