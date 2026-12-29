import type { DesktopFileActions } from '@deepseek-ai/dsh-client-ui-file-actions/types'
/** Typed preload operations exposed only by the Electron shell. */

export type { DesktopChannelState, DesktopChannelChangeResult } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type { DesktopChannelBridge, DesktopChannelState } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type { DesktopKeyboardApi, DesktopShortcutsApi } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import type { IpcMainInvokeEvent } from 'electron'
import type { DesktopBrowserBridge } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'
import type { DesktopFileDrag } from '@deepseek-ai/dsh-util-file-drag'
import type { SharedTextureClientExport } from '@deepseek-ai/dsh-shared-texture/types'
import type { DesktopProductMetadata } from './desktop-product-metadata.ts'

/** Only the product's own startup entry can be switched. Windows may disable it independently. */
export type LoginItemState = 'on' | 'off' | 'blocked' | 'conflict' | 'unsupported'

/** A local wallpaper with an opaque, per-launch ID and a revocable preview URL. */
export interface DesktopBackgroundEntry {
  readonly id: string
  readonly title: string
  readonly kind: 'image' | 'video'
  readonly url: string
}

/** Product wallpaper metadata. Paths stay in the main process. */
export interface DesktopBackgroundState {
  readonly source: 'none' | 'local' | 'engine'
  readonly library: readonly DesktopBackgroundEntry[]
  readonly activeId?: string
  readonly title?: string
  readonly kind?: 'image' | 'video'
  readonly url?: string
  readonly following?: boolean
  readonly preview?: boolean
  readonly problem?: string
}

/** IPC channel names kept private to the desktop application bundle. */
export const DESKTOP_IPC = {
  fileSave: 'dsh-desktop:file-save',
  clipboardImageRead: 'dsh-desktop:clipboard-image-read',
  shortcutsInput: 'dsh-desktop:shortcuts-input',
  shortcutsCloseWindow: 'dsh-desktop:shortcuts-close-window',
  shortcutsGet: 'dsh-desktop:shortcuts-get',
  shortcutsEdit: 'dsh-desktop:shortcuts-edit',
  shortcutsChanged: 'dsh-desktop:shortcuts-changed',
  shortcutsRecording: 'dsh-desktop:shortcuts-recording',
  boot: 'dsh-desktop:boot',
  enterWorkspace: 'dsh-desktop:enter-workspace',
  onboardingActive: 'dsh-desktop:onboarding-active',
  onboardingApiKey: 'dsh-desktop:onboarding-api-key',
  bootFailed: 'dsh-desktop:boot-failed',
  browserAcquire: 'dsh-desktop:browser-acquire',
  browserRelease: 'dsh-desktop:browser-release',
  browserOpenRequested: 'dsh-desktop:browser-open-requested',
  directoryPick: 'dsh-desktop:directory-pick',
  fileDragPrepare: 'dsh-desktop:file-drag-prepare',
  fileDragCancel: 'dsh-desktop:file-drag-cancel',
  fileDragStart: 'dsh-desktop:file-drag-start',
  fileDragRelease: 'dsh-desktop:file-drag-release',
  deviceInfo: 'dsh-desktop:device-info',
  productMetadata: 'dsh-desktop:product-metadata',
  loginItemGet: 'roost-desktop:login-item-get',
  loginItemSet: 'roost-desktop:login-item-set',
  backgroundRead: 'roost-desktop:background-read',
  backgroundPick: 'roost-desktop:background-pick',
  backgroundSelect: 'roost-desktop:background-select',
  backgroundRemove: 'roost-desktop:background-remove',
  backgroundNext: 'roost-desktop:background-next',
  backgroundClear: 'roost-desktop:background-clear',
  backgroundReset: 'roost-desktop:background-reset',
  rendererLeaveRequest: 'dsh-desktop:renderer-leave-request',
  rendererLeaveResponse: 'dsh-desktop:renderer-leave-response',
  localeBootstrap: 'dsh-desktop:locale-bootstrap',
  localeChanged: 'dsh-desktop:locale-changed',
  updatesChannelGet: 'dsh-desktop:updates-channel-get',
  updatesChannelSet: 'dsh-desktop:updates-channel-set',
  updatesChannelChanged: 'dsh-desktop:updates-channel-changed',
  updatesStatus: 'dsh-desktop:updates-status',
  updatesOpen: 'dsh-desktop:updates-open',
  updatesPresentation: 'dsh-desktop:updates-presentation',
  nativeThemeSet: 'dsh-desktop:native-theme-set',
  windowFullscreen: 'dsh-desktop:window-fullscreen',
  windowsAppearance: 'dsh-desktop:windows-appearance',
  windowsMenu: 'dsh-desktop:windows-menu',
  sharedTexture: 'dsh-desktop:shared-texture',
  sharedTextureImported: 'dsh-desktop:shared-texture-imported',
  sharedTextureReleased: 'dsh-desktop:shared-texture-released',
} as const

/** Desktop release update state rendered by desktop-owned UI. */
export type DesktopUpdatePreparationFailureKind = 'stop-failed' | 'tasks-changed' | 'tasks-unavailable' | 'fullscreen-timeout'

export interface DesktopUpdateState {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly message?: string
  /** Main-owned diagnostics without subprocess output or credentials; hidden until expanded. */
  readonly technicalDetails?: string
  readonly percent?: number
  readonly failedOperation?: 'check' | 'download' | 'install' | 'configuration'
  /** Main-owned preparation cause; UI wording is selected by the active locale. */
  readonly preparationFailure?: DesktopUpdatePreparationFailureKind
  /** Current filesystem failure, independent of previous cache cleanup attempts. */
  readonly downloadFailure?: 'space' | 'permission' | 'busy'
}

/** Classified failure copy selected by the Web locale without exposing raw updater diagnostics. */
export type DesktopUpdateFailureKind =
  | 'configuration'
  | 'check'
  | 'check-network'
  | 'download'
  | 'download-network'
  | 'download-space'
  | 'download-permission'
  | 'download-busy'
  | 'install'
  | 'install-network'
  | 'stop-failed'
  | 'tasks-changed'
  | 'tasks-unavailable'
  | 'fullscreen-timeout'

/** Semantic status content; actions open main-process confirmation dialogs only. */
export interface DesktopUpdatePresentation {
  readonly phase: DesktopUpdateState['phase']
  readonly version?: string
  readonly percent?: number
  readonly failure?: DesktopUpdateFailureKind
  readonly configurationError?: DesktopChannelState['error']
}

export interface DesktopRendererLeaveRequest {
  readonly requestId: string
  readonly reason: 'quit'
}

export interface DesktopRendererLeaveResponse {
  readonly requestId: string
  readonly proceed: boolean
}

/** Renderer-owned dirty-state participation in a true application quit. */
export interface DshDesktopRendererLeaveApi {
  onRequest(listener: (request: DesktopRendererLeaveRequest) => void | boolean | Promise<boolean>): () => void
  respond(requestId: string, proceed: boolean): Promise<boolean>
}

/** Product documents cannot supply update versions, package URLs, or installation authorization. */
export interface DshDesktopProductApi {
  readonly fileActions: DesktopFileActions
  readonly protocolVersion: 1
  readonly browser: DesktopBrowserBridge
  readonly fileDrag: DesktopFileDrag
  readonly keyboard: DesktopKeyboardApi
  readonly shortcuts: DesktopShortcutsApi
  /**
   * Local machine description for the feedback questionnaire.
   * @returns `name=value` fields separated by `; `, with no hostname, user name, or serial number.
   */
  deviceInfo(): Promise<string>
  /** Serialization-safe product identity; no paths, credentials, or lifecycle controls. */
  productMetadata(): Promise<DesktopProductMetadata>
  /** Per-user login startup. Both methods return the state read back from Windows. */
  readonly loginItem: {
    get(): Promise<LoginItemState>
    set(enabled: boolean): Promise<LoginItemState>
  }
  /** Only the native picker can add media. Rotation can advance an active local collection without a gesture. */
  readonly background: {
    get(): Promise<DesktopBackgroundState>
    pick(source: 'local' | 'engine'): Promise<DesktopBackgroundState | null>
    select(id: string): Promise<DesktopBackgroundState>
    remove(id: string): Promise<DesktopBackgroundState>
    next(): Promise<DesktopBackgroundState>
    clear(): Promise<DesktopBackgroundState>
    reset(): Promise<DesktopBackgroundState>
  }
  /** Dirty-state gate for a true quit; hides and renderer closes never emit it. */
  readonly rendererLeave: DshDesktopRendererLeaveApi
  /**
   * Textures the Desktop Host presents in this window; see {@link SharedTextureClientExport}. Desktop-internal: frame
   * forwarding consumes it for the document's whole life, so plugins use frame forwarding instead.
   */
  readonly textures: SharedTextureClientExport
  readonly updates: {
    readonly channels: DesktopChannelBridge
    status(): Promise<DesktopUpdatePresentation>
    open(): Promise<void>
    subscribe(listener: (state: DesktopUpdatePresentation) => void): () => void
  }
}

/** Scheme of Desktop-owned application documents. */
export const SCHEME = 'dsh-app'

/**
 * Reject IPC outside the allowed Desktop document origins.
 * @param event - IPC caller whose frame URL supplies the origin.
 * @param hostnames - Desktop document hosts allowed for this operation.
 */
export function assertDesktopSender(event: IpcMainInvokeEvent, hostnames: readonly string[]): void {
  const senderFrame = event.senderFrame
  if (senderFrame === null) throw new Error('dsh desktop: rejected IPC without a sender frame')
  const url = new URL(senderFrame.url)
  if (url.protocol !== `${SCHEME}:` || !hostnames.includes(url.hostname)) {
    throw new Error('dsh desktop: rejected IPC from an unowned renderer')
  }
}
