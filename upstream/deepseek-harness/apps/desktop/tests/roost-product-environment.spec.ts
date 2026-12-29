import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs', () => ({
  resolveDesktopAutoUpdateConfig: () => { throw new Error('Roost must not resolve an update feed') },
  resolveDesktopAutoUpdateEnvironment: () => { throw new Error('Roost must not select an update deployment') },
  resolveDesktopUpdateChannel: () => { throw new Error('Roost must not resolve an update channel') },
}))

import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { loadDesktopPackageEnvironment, validateDesktopPackageEnvironment } from '../scripts/desktop-package-environment.mjs'
import { resolveDesktopPolicyEnvironment } from '../scripts/desktop-policy-environment.mjs'
import {
  resolveRoostDesktopSeedDirectory,
  resolveRoostDesktopProduct,
  ROOST_DESKTOP_PRODUCT,
  validateRoostDesktopSeedDirectory,
  validateRoostDesktopProduct,
} from '../scripts/roost-product-environment.mjs'

const WINDOWS = { platform: 'win32', arch: 'x64' } as const
const ROOST = {
  DSH_DESKTOP_PRODUCT: 'roost',
  DSH_DESKTOP_TARGET_PLATFORM: 'win32',
  DSH_DESKTOP_TARGET_ARCH: 'x64',
  DSH_DESKTOP_UNSIGNED: '1',
} as const

async function withDirectory(action: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'roost-product-'))
  try {
    await action(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function writeSeedFixture(directory: string): Promise<void> {
  const contents = new Map([
    ['package.json', '{"name":"roost-seed-fixture"}\n'],
    ['LICENSE', 'fixture license\n'],
    ['src/main.js', 'export const fixture = true\n'],
    ['web/index.html', '<!doctype html>\n'],
    ['src/optional.js', 'export const optional = true\n'],
  ])
  const files = []
  for (const [path, body] of contents) {
    const target = join(directory, ...path.split('/'))
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, body)
    const bytes = Buffer.from(body)
    files.push({ path, size: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  await writeFile(join(directory, 'roost-seed-manifest.json'), `${JSON.stringify({
    schemaVersion: 1,
    kind: 'roost-seed',
    component: { version: '1.2.8' },
    seedMetadata: { path: 'roost-seed-manifest.json' },
    ownership: { managed: { files } },
  })}\n`)
}

describe('Roost Desktop product selection', () => {
  it('requires an explicit known product marker and keeps the default selection unchanged', () => {
    expect(resolveRoostDesktopProduct({})).toBeUndefined()
    expect(resolveRoostDesktopProduct(ROOST)).toBe(ROOST_DESKTOP_PRODUCT)
    expect(() => resolveRoostDesktopProduct({ DSH_DESKTOP_PRODUCT: 'deepseek-harness' }))
      .toThrow('DSH_DESKTOP_PRODUCT must be roost')
  })

  it('ignores platform dotenv files and strips inherited release configuration', async () => {
    await withDirectory(async (directory) => {
      await writeFile(join(directory, '.env.windows'), 'UNSUPPORTED_SETTING=must-not-be-read\n')
      const selected = loadDesktopPackageEnvironment('win32', {
        ...ROOST,
        PATH: 'build-tools',
        DSH_DESKTOP_APP_ID: 'com.override.desktop',
        DSH_DESKTOP_AUTO_UPDATE_ENV: 'production',
        DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'not-a-url',
        DSH_DESKTOP_UPDATE_CHANNEL: 'nightly',
        DSH_DESKTOP_WINDOWS_TOKEN_PIN: 'stale-signing-field',
        DSH_CLIENT_COMMIT_HASH: '0123456789abcdef0123456789abcdef01234567',
        DSH_PACKAGING_PRESET: 'production',
        DSH_PACKAGING_CONFIG_DIR: 'stale-config',
        DOWNLOAD_TEST_ORIGIN: 'not-a-url',
        PACKAGE_WINDOWS_COMPRESSION_LEVEL: '7',
      }, directory, { unsigned: true })

      expect(selected).toMatchObject({
        PATH: 'build-tools',
        PACKAGE_WINDOWS_COMPRESSION_LEVEL: '7',
        DSH_DESKTOP_PRODUCT: 'roost',
        DSH_DESKTOP_APP_ID: ROOST_DESKTOP_PRODUCT.appId,
        DSH_DESKTOP_UNSIGNED: '1',
        DSH_CLIENT_COMMIT_HASH: '0123456789abcdef0123456789abcdef01234567',
      })
      expect(selected).not.toHaveProperty('DSH_DESKTOP_TARGET_PLATFORM')
      expect(selected).not.toHaveProperty('DSH_DESKTOP_TARGET_ARCH')
      expect(selected).not.toHaveProperty('DSH_DESKTOP_AUTO_UPDATE_ENV')
      expect(selected).not.toHaveProperty('DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN')
      expect(selected).not.toHaveProperty('DSH_DESKTOP_UPDATE_CHANNEL')
      expect(selected).not.toHaveProperty('DSH_DESKTOP_WINDOWS_TOKEN_PIN')
      expect(selected).not.toHaveProperty('DSH_PACKAGING_PRESET')
      expect(selected).not.toHaveProperty('DSH_PACKAGING_CONFIG_DIR')
      expect(selected).not.toHaveProperty('DOWNLOAD_TEST_ORIGIN')
    })
  })

  it('rejects non-Windows-x64 and signed Roost combinations', () => {
    expect(() => validateRoostDesktopProduct(ROOST, { platform: 'darwin', arch: 'x64' }, { unsigned: true }))
      .toThrow('win32 x64 unsigned')
    expect(() => validateRoostDesktopProduct(ROOST, { platform: 'win32', arch: 'arm64' }, { unsigned: true }))
      .toThrow('win32 x64 unsigned')
    expect(() => validateRoostDesktopProduct(ROOST, WINDOWS, { unsigned: false }))
      .toThrow('win32 x64 unsigned')
    expect(() => {
      validateDesktopPackageEnvironment(ROOST, WINDOWS, { unsigned: false })
    }).toThrow('win32 x64 unsigned')
  })
})

describe('Roost Desktop manual-update packaging', () => {
  it('does not resolve mandatory-update policy or auto-update deployment', () => {
    expect(resolveDesktopPolicyEnvironment({
      ...ROOST,
      DSH_DESKTOP_AUTO_UPDATE_ENV: 'production',
      DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'not-a-url',
    })).toBeUndefined()
    expect(() => {
      validateDesktopPackageEnvironment(ROOST, WINDOWS, { unsigned: true })
    }).not.toThrow()
  })

  it('packages fixed Roost identity without protocols, publish, update channel, or policy metadata', () => {
    const seedDirectory = join(tmpdir(), 'roost-seed-config-only')
    const config = createElectronBuilderConfig({
      ...ROOST,
      ROOST_DESKTOP_SEED_DIR: seedDirectory,
      DSH_DESKTOP_APP_ID: 'com.override.desktop',
      DSH_DESKTOP_MANDATORY_UPDATE_TEST_ORIGIN: 'not-a-url',
      DOWNLOAD_TEST_ORIGIN: 'not-a-url',
    }, 'win32', 'x64')

    expect(config).toMatchObject({
      appId: 'com.roost.desktop',
      productName: 'Roost Desktop',
      publish: null,
      win: { forceCodeSigning: false },
      extraMetadata: {
        dshDesktopAppId: ROOST_DESKTOP_PRODUCT.appId,
        roostDesktop: { productRelease: '1.0.0', updateMode: 'manual' },
      },
    })
    expect(config.artifactName).toBe('roost-desktop-1.0.0-${os}-${arch}-unsigned.${ext}')
    expect(config.electronLanguages).toEqual(['zh-CN', 'en-US'])
    expect(config.asarUnpack.join('\n')).not.toMatch(/libreoffice-kit-win32-x64/u)
    expect(config.nsis.include).toMatch(/roost-installer\.nsh$/u)
    expect(config.extraResources).toContainEqual({ from: seedDirectory, to: 'roost-qq' })
    expect(config.win.icon).toMatch(/roost\.ico$/u)
    expect(config.nsis.installerIcon).toBe(config.win.icon)
    expect(config.nsis.uninstallerIcon).toBe(config.win.icon)
    expect(config.extraResources).toContainEqual({ from: config.win.icon, to: 'tray.ico' })
    expect(config.extraResources.find(entry => entry.to === 'icon.png')?.from).toMatch(/roost-icon\.png$/u)
    expect(config).not.toHaveProperty('protocols')
    expect(config.extraMetadata).not.toHaveProperty('dshMandatoryUpdatePolicy')
    expect(config.extraMetadata).not.toHaveProperty('dshDesktopUpdateChannel')
  })

  it('treats an explicit signed or foreign target as an invalid product combination', () => {
    expect(() => createElectronBuilderConfig({ ...ROOST, DSH_DESKTOP_UNSIGNED: '0' }, 'win32', 'x64'))
      .toThrow('win32 x64 unsigned')
    expect(() => createElectronBuilderConfig({
      ...ROOST, DSH_DESKTOP_TARGET_PLATFORM: 'darwin',
    }, 'win32', 'x64')).toThrow('win32 x64 unsigned')
    expect(() => createElectronBuilderConfig({
      ...ROOST, DSH_DESKTOP_TARGET_ARCH: 'arm64',
    }, 'win32', 'x64')).toThrow('win32 x64 unsigned')
  })

  it('requires an explicit absolute seed directory and defers its inventory check until beforePack', async () => {
    expect(() => createElectronBuilderConfig({ ...ROOST }, 'win32', 'x64'))
      .toThrow('ROOST_DESKTOP_SEED_DIR must be an absolute directory')
    expect(() => resolveRoostDesktopSeedDirectory({ ROOST_DESKTOP_SEED_DIR: 'relative/seed' }))
      .toThrow('absolute directory')
    const seedDirectory = join(tmpdir(), 'missing-roost-seed-inventory')
    expect(resolveRoostDesktopSeedDirectory({ ROOST_DESKTOP_SEED_DIR: seedDirectory })).toBe(seedDirectory)
    await expect(validateRoostDesktopSeedDirectory(seedDirectory))
      .rejects.toThrow('Roost seed directory is missing')
  })

  it('validates any nonempty seed inventory with required files and rejects unlisted content', async () => {
    await withDirectory(async (directory) => {
      await writeSeedFixture(directory)
      await expect(validateRoostDesktopSeedDirectory(directory))
        .resolves.toEqual({ fileCount: 5, version: '1.2.8' })
      await writeFile(join(directory, 'unlisted.txt'), 'not in the manifest\n')
      await expect(validateRoostDesktopSeedDirectory(directory))
        .rejects.toThrow('files do not match the manifest inventory')
    })
  })

  it('preserves data and skips shared DSH PATH and protocol cleanup in the Roost NSIS preprocessor branches', async () => {
    const wrapper = await readFile(new URL('../scripts/roost-installer.nsh', import.meta.url), 'utf8')
    const uninstaller = await readFile(new URL('../installer/uninstall.nsh', import.meta.url), 'utf8')
    expect(wrapper).toContain('!define ROOST_DESKTOP_MANUAL_PRODUCT 1')
    expect(wrapper).toContain('!define ROOST_LOGIN_NAME "com.roost.desktop"')
    expect(wrapper).toContain('!define ROOST_LOGIN_FLAG "--roost-login"')
    const installer = await readFile(new URL('../scripts/installer.nsh', import.meta.url), 'utf8')
    expect(installer).toContain('ReadRegStr $RoostPreviousDirectory HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation')
    expect(installer).toContain('"$RoostPreviousDirectory\\${APP_EXECUTABLE_FILENAME}" ${ROOST_LOGIN_FLAG}')
    expect(installer).toContain('WriteRegStr HKCU "${ROOST_LOGIN_KEY}" "${ROOST_LOGIN_NAME}"')
    expect(installer).not.toContain('WriteRegBin HKCU')
    expect(wrapper).toContain('!include "${__FILEDIR__}\\installer.nsh"')
    expect(uninstaller).toMatch(/Function un\.CleanData\s+!ifdef ROOST_DESKTOP_MANUAL_PRODUCT\s+Return\s+!endif/u)
    const cleanRegistration = uninstaller.slice(
      uninstaller.indexOf('Function un.CleanRegistration'),
      uninstaller.indexOf('Function un.RunRegistrationCleanup'),
    )
    const ownershipRead = cleanRegistration.indexOf('ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation')
    const roostReturn = cleanRegistration.indexOf('!ifdef ROOST_DESKTOP_MANUAL_PRODUCT')
    expect(cleanRegistration).toContain('"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" ${ROOST_LOGIN_FLAG}')
    const removeStartup = cleanRegistration.indexOf('DeleteRegValue HKCU "${ROOST_LOGIN_KEY}" "${ROOST_LOGIN_NAME}"')
    expect(removeStartup).toBeGreaterThan(roostReturn)
    expect(cleanRegistration.indexOf('${If} ${isUpdated}')).toBeLessThan(ownershipRead)
    expect(ownershipRead).toBeLessThan(roostReturn)
    expect(cleanRegistration.lastIndexOf('StrCpy $UnDirectoryOnly 1', roostReturn)).toBeGreaterThan(ownershipRead)
    expect(roostReturn)
      .toBeLessThan(cleanRegistration.indexOf('Delete "$PLUGINSDIR\\unowned-path"'))
    expect(roostReturn)
      .toBeLessThan(cleanRegistration.indexOf('Call un.RunRegistrationCleanup'))
    expect(uninstaller).toMatch(
      /Function un\.FinishCleanup[\s\S]+?!ifdef ROOST_DESKTOP_MANUAL_PRODUCT\s+StrCpy \$UnRegistrationEligible 0\s+!else/u,
    )
  })
})
