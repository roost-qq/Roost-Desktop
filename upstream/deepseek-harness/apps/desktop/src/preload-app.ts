import type { FileSaveResult } from '@deepseek-ai/dsh-client-ui-file-actions/types'
/** Origin-scoped boot, native directory selection, host paths of picked files, and update presentation with native confirmation actions. */

import type { DesktopChannelState, DesktopChannelChangeResult } from '@deepseek-ai/dsh-client-ui-settings-general/types'
import type { DesktopShortcutInput, ShortcutConfigSnapshot, ShortcutSaveResult } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  DESKTOP_IPC, SCHEME,
  type DesktopRendererLeaveRequest,
  type DshDesktopProductApi,
  type DesktopUpdatePresentation,
} from './ipc.ts'
import { PLATFORM_IPC } from './platform-ipc.ts'
import { markDocumentPlatform, syncWindowFullscreen } from './preload-platform.ts'
import { syncNativeTheme } from './preload-theme.ts'
import { syncWindowsAppearance } from './preload-windows.ts'
import { installMandatoryUpdateOverlay } from './preload-mandatory-overlay.ts'
import { createDesktopBrowserBridge } from './preload-browser.ts'
import type { FileDragHandle } from '@deepseek-ai/dsh-util-file-drag'
import { createSharedTextureClientExport } from './shared-texture/preload.ts'

function createProductApi(): DshDesktopProductApi {
  const editBackground = (channel: typeof DESKTOP_IPC.backgroundSelect | typeof DESKTOP_IPC.backgroundRemove, id: unknown) => {
    if (!navigator.userActivation.isActive || typeof id !== 'string' || !/^[a-f0-9-]{36}$/u.test(id)) {
      return Promise.reject(new Error('Roost Desktop: changing a saved background requires user interaction and a valid ID'))
    }
    return ipcRenderer.invoke(channel, id)
  }
  const rendererLeaveListeners = new Set<
    (request: DesktopRendererLeaveRequest) => void | boolean | Promise<boolean>
  >()
  const respondRendererLeave = (requestId: string, proceed: boolean): Promise<boolean> => ipcRenderer.invoke(
    DESKTOP_IPC.rendererLeaveResponse,
    Object.freeze({ requestId, proceed }),
  ) as Promise<boolean>
  const respondRendererLeaveSafely = (requestId: string, proceed: boolean): void => {
    void respondRendererLeave(requestId, proceed).catch(() => {
      // Main-process shutdown or renderer loss has already cancelled the request.
    })
  }
  const handleRendererLeaveRequest = (_event: Electron.IpcRendererEvent, input: unknown): void => {
    if (typeof input !== 'object' || input === null) return
    const candidate = input as Partial<DesktopRendererLeaveRequest>
    if (typeof candidate.requestId !== 'string' || candidate.requestId.length === 0 || candidate.reason !== 'quit') return
    const request: DesktopRendererLeaveRequest = Object.freeze({
      requestId: candidate.requestId,
      reason: 'quit',
    })
    const listener = [...rendererLeaveListeners].at(-1)
    if (listener === undefined) {
      // No product runtime subscriber means there is no renderer-owned dirty
      // state to preserve; a setup failure must not strand ordinary quits.
      respondRendererLeaveSafely(request.requestId, true)
      return
    }
    let handled: void | boolean | Promise<boolean>
    try {
      handled = listener(request)
    } catch {
      respondRendererLeaveSafely(request.requestId, false)
      return
    }
    if (handled === undefined) return
    void Promise.resolve(handled).then(
      (proceed: unknown) => { respondRendererLeaveSafely(request.requestId, proceed === true) },
      () => { respondRendererLeaveSafely(request.requestId, false) },
    )
  }
  ipcRenderer.on(DESKTOP_IPC.rendererLeaveRequest, handleRendererLeaveRequest)

  return {
    protocolVersion: 1,
    fileActions: {
      save: request => ipcRenderer.invoke(DESKTOP_IPC.fileSave, request) as Promise<FileSaveResult>,
      readClipboardImage: url => ipcRenderer.invoke(DESKTOP_IPC.clipboardImageRead, url) as
        Promise<{ bytes: Uint8Array; mediaType: string }>,
    },
    browser: createDesktopBrowserBridge(),
    fileDrag: {
      prepare: (source, requestId) => ipcRenderer.invoke(DESKTOP_IPC.fileDragPrepare, source, requestId) as
        Promise<FileDragHandle | undefined>,
      cancel: (requestId) => { void ipcRenderer.invoke(DESKTOP_IPC.fileDragCancel, requestId).catch((_error: unknown) => {
        // Main-process shutdown cancels any remaining preparations.
      }) },
      start: handle => ipcRenderer.invoke(DESKTOP_IPC.fileDragStart, handle) as Promise<boolean>,
      release: (handle) => { void ipcRenderer.invoke(DESKTOP_IPC.fileDragRelease, handle).catch((_error: unknown) => {
        // Main-process shutdown also releases every prepared file.
      }) },
    },
    deviceInfo: () => ipcRenderer.invoke(DESKTOP_IPC.deviceInfo) as Promise<string>,
    productMetadata: () => ipcRenderer.invoke(DESKTOP_IPC.productMetadata),
    loginItem: {
      get: () => ipcRenderer.invoke(DESKTOP_IPC.loginItemGet),
      set: (enabled) => {
        if (!navigator.userActivation.isActive || typeof enabled !== 'boolean') {
          return Promise.reject(new Error('Roost Desktop: startup changes require user interaction'))
        }
        return ipcRenderer.invoke(DESKTOP_IPC.loginItemSet, enabled)
      },
    },
    background: {
      get: () => ipcRenderer.invoke(DESKTOP_IPC.backgroundRead),
      pick: (source: unknown) => {
        if (!navigator.userActivation.isActive || (source !== 'local' && source !== 'engine')) {
          return Promise.reject(new Error('Roost Desktop: choosing a background requires user interaction'))
        }
        return ipcRenderer.invoke(DESKTOP_IPC.backgroundPick, source)
      },
      select: id => editBackground(DESKTOP_IPC.backgroundSelect, id),
      remove: id => editBackground(DESKTOP_IPC.backgroundRemove, id),
      next: (...args: unknown[]) => args.length === 0
        ? ipcRenderer.invoke(DESKTOP_IPC.backgroundNext)
        : Promise.reject(new Error('Roost Desktop: background rotation takes no arguments')),
      clear: () => {
        if (!navigator.userActivation.isActive) {
          return Promise.reject(new Error('Roost Desktop: clearing a background requires user interaction'))
        }
        return ipcRenderer.invoke(DESKTOP_IPC.backgroundClear)
      },
      reset: () => {
        if (!navigator.userActivation.isActive) {
          return Promise.reject(new Error('Roost Desktop: resetting a background requires user interaction'))
        }
        return ipcRenderer.invoke(DESKTOP_IPC.backgroundReset)
      },
    },
    rendererLeave: {
      onRequest(listener) {
        rendererLeaveListeners.add(listener)
        return () => { rendererLeaveListeners.delete(listener) }
      },
      respond: respondRendererLeave,
    },
    keyboard: {
      closeWindow: revision => ipcRenderer.invoke(DESKTOP_IPC.shortcutsCloseWindow, revision) as Promise<void>,
      subscribe: (listener) => {
        const handle = (_event: Electron.IpcRendererEvent, input: DesktopShortcutInput): void => {
          if (input.kind === 'iframe') {
            const element = document.activeElement
            if (!(element instanceof HTMLIFrameElement) || !element.isConnected
              || !element.matches('iframe[data-sidebar-browser-frame], iframe[data-html-preview]')) return
            if (input.frameName === '' || element.name !== input.frameName) return
          }
          if (input.kind === 'webview') {
            const element = document.activeElement
            if (element?.matches('webview[data-sidebar-browser-frame]') !== true || !element.isConnected
              || input.frameName === '' || element.getAttribute('name') !== input.frameName) return
          }
          listener(input)
        }
        ipcRenderer.on(DESKTOP_IPC.shortcutsInput, handle)
        return () => { ipcRenderer.off(DESKTOP_IPC.shortcutsInput, handle) }
      },
    },
    shortcuts: {
      get: definitions => ipcRenderer.invoke(DESKTOP_IPC.shortcutsGet, definitions) as Promise<ShortcutConfigSnapshot>,
      edit: (edit, revision) => ipcRenderer.invoke(DESKTOP_IPC.shortcutsEdit, edit, revision) as Promise<ShortcutSaveResult>,
      recording: active => ipcRenderer.invoke(DESKTOP_IPC.shortcutsRecording, active) as Promise<void>,
      subscribe(listener) {
        const handle = (_event: Electron.IpcRendererEvent, snapshot: ShortcutConfigSnapshot): void => { listener(snapshot) }
        ipcRenderer.on(DESKTOP_IPC.shortcutsChanged, handle)
        return () => { ipcRenderer.off(DESKTOP_IPC.shortcutsChanged, handle) }
      },
    },
    textures: createSharedTextureClientExport(ipcRenderer),
    updates: {
      channels: {
        get: () => ipcRenderer.invoke(DESKTOP_IPC.updatesChannelGet) as Promise<DesktopChannelState>,
        set: channel => ipcRenderer.invoke(DESKTOP_IPC.updatesChannelSet, channel) as Promise<DesktopChannelChangeResult>,
        subscribe(listener) {
          const handle = (_event: Electron.IpcRendererEvent, state: DesktopChannelState): void => { listener(state) }
          ipcRenderer.on(DESKTOP_IPC.updatesChannelChanged, handle)
          return () => { ipcRenderer.off(DESKTOP_IPC.updatesChannelChanged, handle) }
        },
      },
      status: () => ipcRenderer.invoke(DESKTOP_IPC.updatesStatus) as Promise<DesktopUpdatePresentation>,
      open: () => ipcRenderer.invoke(DESKTOP_IPC.updatesOpen) as Promise<void>,
      subscribe(listener) {
        const handle = (_event: Electron.IpcRendererEvent, state: DesktopUpdatePresentation): void => { listener(state) }
        ipcRenderer.on(DESKTOP_IPC.updatesPresentation, handle)
        return () => { ipcRenderer.off(DESKTOP_IPC.updatesPresentation, handle) }
      },
    },
  }
}

if (location.protocol === `${SCHEME}:` && location.hostname === 'app') {
  // Chromium commits about:blank without Electron's cancellable navigation events.
  navigation.addEventListener('navigate', (event) => {
    if (new URL(event.destination.url).protocol === 'about:') event.preventDefault()
  })
  contextBridge.exposeInMainWorld('dshOnboarding', {
    hasApiKey: () => ipcRenderer.invoke(DESKTOP_IPC.onboardingApiKey) as Promise<boolean>,
    setActive: (active: boolean) => { ipcRenderer.send(DESKTOP_IPC.onboardingActive, active) },
  })
  ipcRenderer.on(DESKTOP_IPC.enterWorkspace, () => {
    const body = document.body
    const previous = body.getAttribute('tabindex')
    body.tabIndex = -1
    body.focus({ preventScroll: true })
    if (previous === null) body.removeAttribute('tabindex')
    else body.setAttribute('tabindex', previous)
  })
  syncWindowsAppearance()
  if (process.platform === 'win32') installMandatoryUpdateOverlay()
  contextBridge.exposeInMainWorld('__DSH_DIRECTORY_PICKER__', {
    pick: () => ipcRenderer.invoke(DESKTOP_IPC.directoryPick) as Promise<string | null>,
  })
  // The composer cites dropped, picked, and pasted files and folders that
  // have a real path as `@path` references instead of uploading them; a
  // File without one (pasted bytes) answers '' and uploads as before.
  contextBridge.exposeInMainWorld('__DSH_HOST_PATHS__', {
    pathFor: (file: File) => webUtils.getPathForFile(file),
  })
  contextBridge.exposeInMainWorld('dshDesktopBoot', {
    ready: () => ipcRenderer.invoke(DESKTOP_IPC.boot) as Promise<unknown>,
    failed: (message: string) => ipcRenderer.invoke(DESKTOP_IPC.bootFailed, message) as Promise<void>,
  })
  contextBridge.exposeInMainWorld('dshPlatform', {
    open: (page: 'usage' | 'top-up', bounds: { x: number; y: number; width: number; height: number }) => ipcRenderer.invoke(PLATFORM_IPC.open, page, bounds),
    setBounds: (bounds: { x: number; y: number; width: number; height: number }) => ipcRenderer.invoke(PLATFORM_IPC.bounds, bounds),
    close: () => ipcRenderer.invoke(PLATFORM_IPC.close),
  })
}

markDocumentPlatform()
syncWindowFullscreen()
syncNativeTheme()
// Main-process IPC also verifies the owning window and top frame.
contextBridge.exposeInMainWorld('dshDesktop', location.protocol === `${SCHEME}:` && location.hostname === 'app' && process.isMainFrame ? createProductApi() : { protocolVersion: 1 })

if (location.protocol === `${SCHEME}:` && location.hostname === 'app') {
  contextBridge.exposeInMainWorld('__DSH_LOCALE__', {
    read: () => ipcRenderer.invoke(DESKTOP_IPC.localeBootstrap),
    onChange: (locale: string) => { ipcRenderer.send(DESKTOP_IPC.localeChanged, locale) },
  })
}
