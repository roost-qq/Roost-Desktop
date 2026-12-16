import { describe, expect, it, vi } from 'vitest'
import { createLoginItem, isLoginLaunch } from '../src/roost/login-item.ts'

const path = 'E:\\桌面 应用\\Roost Desktop.exe'
const entry = {
  name: 'com.roost.desktop', path, scope: 'user', args: ['--roost-login'], enabled: true,
} satisfies Electron.LaunchItems

function fixture(initial?: Electron.LaunchItems) {
  let item = initial
  const application = {
    getLoginItemSettings: vi.fn((): Electron.LoginItemSettings => ({
      openAtLogin: item?.scope === 'user' && item.name === entry.name && item.path === path
        && item.args.join(' ') === '--roost-login',
      executableWillLaunchAtLogin: item?.enabled ?? false,
      launchItems: item ? [{ ...item, args: item.args.filter(arg => !arg.startsWith('--')) }] : [],
      wasOpenedAtLogin: false, status: 'not-registered',
    })),
    setLoginItemSettings: vi.fn((settings: Electron.Settings) => { item = settings.openAtLogin ? entry : undefined }),
  }
  return { ...application, login: createLoginItem(application, path) }
}

describe('Roost login startup', () => {
  it('only acts on the packaged product login argument', () => {
    expect(isLoginLaunch(true, ['desktop', '--roost-login'])).toBe(true)
    expect(isLoginLaunch(false, ['desktop', '--roost-login'])).toBe(false)
    expect(isLoginLaunch(true, ['desktop', '--roost-login=false'])).toBe(false)
    expect(isLoginLaunch(true, ['desktop', '--roost-login', '--updated'])).toBe(false)
  })

  it('defaults off, uses the same fixed path and arguments and verifies both changes', () => {
    const { login, getLoginItemSettings, setLoginItemSettings } = fixture()
    expect(login.read()).toBe('off')
    expect(login.set(false)).toBe('off')
    expect(setLoginItemSettings).not.toHaveBeenCalled()
    expect(login.set(true)).toBe('on')
    expect(login.set(true)).toBe('on')
    expect(login.set(false)).toBe('off')
    expect(getLoginItemSettings).toHaveBeenCalledWith({ path, args: entry.args })
    expect(setLoginItemSettings.mock.calls).toEqual([true, false].map(openAtLogin =>
      [{ name: entry.name, path, args: entry.args, openAtLogin }]))
  })

  it('recognizes an exact command when Chromium omits switches from the argument list', () => {
    const { login, getLoginItemSettings } = fixture(entry)
    expect(getLoginItemSettings().launchItems[0]!.args).toEqual([])
    expect(login.read()).toBe('on')
  })

  it('preserves a Windows block until the user explicitly removes the entry', () => {
    const { login, setLoginItemSettings } = fixture({ ...entry, enabled: false })
    expect(login.read()).toBe('blocked')
    expect(login.set(true)).toBe('blocked')
    expect(setLoginItemSettings).not.toHaveBeenCalled()
    expect(login.set(false)).toBe('off')
    expect(setLoginItemSettings).toHaveBeenCalledOnce()
  })

  it.each([
    { ...entry, scope: 'machine' as const }, { ...entry, name: 'different' },
    { ...entry, path: 'E:\\Elsewhere.exe' }, { ...entry, args: [...entry.args, '--other'] },
  ])('does not change another entry (%j)', (other) => {
    const { login, setLoginItemSettings } = fixture(other)
    expect(login.set(false)).toBe('conflict')
    expect(login.set(true)).toBe('conflict')
    expect(setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('does not report success for ignored writes or unreadable settings', () => {
    const { login, getLoginItemSettings, setLoginItemSettings } = fixture()
    setLoginItemSettings.mockImplementationOnce(() => {})
    expect(login.set(true)).toBe('off')
    getLoginItemSettings.mockImplementationOnce(() => { throw new Error('denied') })
    expect(() => login.set(true)).toThrow('denied')
    expect(setLoginItemSettings).toHaveBeenCalledOnce()
  })
})
