/** Per-user Windows startup for the packaged Roost executable. */
import type { App } from 'electron'
import type { LoginItemState } from '../ipc.ts'
import { PRODUCT_CONFIG } from './product-config.ts'

const LOGIN_ARGUMENT = '--roost-login'
const LOGIN_NAME = PRODUCT_CONFIG.identity.appId

/** Only the installed Roost product interprets the login flag, never an installer relaunch. */
export function isLoginLaunch(packagedRoost: boolean, argv: readonly string[]): boolean {
  return packagedRoost && argv.includes(LOGIN_ARGUMENT) && !argv.includes('--updated')
}

/** Read and change the fixed entry without accepting a path, name or command from the renderer. */
export function createLoginItem(application: Pick<App, 'getLoginItemSettings' | 'setLoginItemSettings'>, path: string) {
  const options = { path, args: [LOGIN_ARGUMENT] }
  const read = (): LoginItemState => {
    const settings = application.getLoginItemSettings(options)
    const item = settings.launchItems.find(entry => entry.scope === 'user' && entry.name === LOGIN_NAME)
    if (item === undefined) return settings.openAtLogin || settings.executableWillLaunchAtLogin ? 'conflict' : 'off'
    // Electron compares the AppUserModelID command verbatim in openAtLogin. Chromium's
    // LaunchItems.args omits switches such as --roost-login, even for an exact match.
    if (!settings.openAtLogin || item.path.toLowerCase() !== path.toLowerCase()) return 'conflict'
    return item.enabled ? 'on' : 'blocked'
  }
  return {
    read,
    set(enabled: boolean): LoginItemState {
      const current = read()
      if (current === 'conflict' || (enabled ? current !== 'off' : current === 'off')) return current
      application.setLoginItemSettings({ ...options, name: LOGIN_NAME, openAtLogin: enabled })
      return read()
    },
  }
}
