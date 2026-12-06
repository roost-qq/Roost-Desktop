import { expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs', () => ({
  resolveDesktopAutoUpdateConfig: () => undefined,
  resolveDesktopAutoUpdateEnvironment: () => 'production',
  resolveDesktopUpdateChannel: () => 'stable',
}))

import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'

it('leaves upstream Office unpacking and Electron locales unchanged', () => {
  const config = createElectronBuilderConfig({
    DSH_DESKTOP_APP_ID: 'com.example.upstream',
    DSH_DESKTOP_UNSIGNED: '1',
    DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'https://policy.example/',
  }, 'win32', 'x64')
  expect(config).not.toHaveProperty('electronLanguages')
  expect(config.asarUnpack.join('\n')).toContain('@deepseek-ai/libreoffice-kit-win32-x64')
})
