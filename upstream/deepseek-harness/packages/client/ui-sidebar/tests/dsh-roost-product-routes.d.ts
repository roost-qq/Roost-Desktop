declare module '*dsh-roost/client/src/app/product-routes.js' {
  export interface DshRoostProductPanelItem {
    readonly id: string
    readonly panelId: string
    readonly section: string
    readonly order: number
  }

  export const PRODUCT_PAGES: Readonly<
    Record<string, readonly string[] | undefined>
  >
  export const PRODUCT_PANEL_ITEMS: readonly DshRoostProductPanelItem[]
}
