import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { win32 } from 'node:path'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { boot, composeEntries, loadOptionalPatches, loadOverlayPatches, renderConfigDump } from '@deepseek-ai/dsh-app-boot'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { applyRoostProfileDefaults, installationWorkspaces } from '../src/project-manager.ts'
import {
  bootstrapDesktopProduct,
  desktopAboutVersion,
  desktopProductMessage,
  desktopWindowTitle,
  resolveRoostProgramDirectory,
  selectDesktopProduct,
  shouldShowDesktopWelcome,
  type RoostDesktopProduct,
  type RoostProductApplication,
} from '../src/roost-product.ts'

const INSTALLATION_DIRECTORY = 'C:\\Program Files\\Roost Desktop'

function packagedManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    dshDesktopAppId: 'com.roost.desktop',
    roostDesktop: {
      productRelease: '0.1.0-dev.1',
      updateMode: 'manual',
    },
    ...overrides,
  }
}

function mockApplication(calls: string[] = []): RoostProductApplication {
  return {
    setName: vi.fn((name: string) => { calls.push(`name:${name}`) }),
    setAppUserModelId: vi.fn((id: string) => { calls.push(`app-id:${id}`) }),
    setPath: vi.fn((name, path) => { calls.push(`path:${name}:${path}`) }),
  }
}

describe('desktop product selection', () => {
  it('keeps upstream behavior without a packaged marker or development opt-in', () => {
    const application = mockApplication()
    const environment: NodeJS.ProcessEnv = {
      DSH_HOME: 'C:\\existing-dsh',
      LOCALAPPDATA: 'C:\\Users\\Roost Tester\\AppData\\Local',
    }
    const calls: string[] = []

    const product = bootstrapDesktopProduct({
      application,
      environment,
      isPackaged: true,
      installationDirectory: INSTALLATION_DIRECTORY,
      manifest: { dshDesktopAppId: 'com.deepseek.dsh' },
      platform: 'win32',
      arch: 'x64',
      preparePath: (path) => { calls.push(`prepare:${path}`) },
    })

    expect(product.kind).toBe('upstream')
    expect(calls).toEqual([])
    expect(environment.DSH_HOME).toBe('C:\\existing-dsh')
  })

  it('selects Roost in development only through the explicit product environment', () => {
    expect(selectDesktopProduct({
      environment: { DSH_DESKTOP_PRODUCT: 'roost' },
      isPackaged: false,
      manifest: {},
      platform: 'win32',
      arch: 'x64',
    })).toMatchObject({ kind: 'roost' })
    expect(selectDesktopProduct({
      environment: {},
      isPackaged: false,
      manifest: {},
      platform: 'win32',
      arch: 'x64',
    })).toEqual({ kind: 'upstream' })
  })

  it('does not let the development environment override packaged identity', () => {
    expect(selectDesktopProduct({
      environment: { DSH_DESKTOP_PRODUCT: 'roost' },
      isPackaged: true,
      manifest: { dshDesktopAppId: 'com.deepseek.dsh' },
      platform: 'win32',
      arch: 'x64',
    })).toEqual({ kind: 'upstream' })
  })

  it.each([
    ['missing appId', { dshDesktopAppId: undefined }],
    ['non-manual updates', { roostDesktop: { productRelease: '0.1.0-dev.0', updateMode: 'automatic' } }],
    ['invalid release', { roostDesktop: { productRelease: 'development', updateMode: 'manual' } }],
  ])('rejects malformed packaged metadata: %s', (_name, overrides) => {
    expect(() => selectDesktopProduct({
      environment: {},
      isPackaged: true,
      manifest: packagedManifest(overrides),
      platform: 'win32',
      arch: 'x64',
    })).toThrow()
  })

  it.each([
    ['darwin', 'x64'],
    ['win32', 'arm64'],
  ])('rejects packaged Roost outside Windows x64 on %s/%s', (platform, arch) => {
    expect(() => selectDesktopProduct({
      environment: {},
      isPackaged: true,
      manifest: packagedManifest(),
      platform,
      arch,
    })).toThrow('win32 x64')
  })
})

describe('early Roost bootstrap', () => {
  it('sets identity, isolated paths, and managed environment in startup order', () => {
    const calls: string[] = []
    const application = mockApplication(calls)
    const dataRoot = 'D:\\用户 数据\\Roost Desktop'
    const environment: NodeJS.ProcessEnv = {
      DSH_DESKTOP_PRODUCT: 'roost',
      ROOST_DESKTOP_DATA_ROOT: dataRoot,
      LOCALAPPDATA: 'C:\\Users\\Fallback\\AppData\\Local',
      dsh_home: 'C:\\Users\\Fallback\\.dsh',
      Dsh_Roost_Data: 'C:\\Users\\Fallback\\.dsh\\dsh-roost',
      roost_home: 'C:\\Users\\Fallback\\.dsh\\services\\roost',
      roost_desktop_managed: '0',
      ROOST_DESKTOP_QQ_DIR: 'C:\\stale-qq',
      roost_desktop_qq_dir: 'C:\\other-qq',
      roost_desktop_parent_origin: 'https://stale.example',
      dsh_desktop_user_data_dir: 'C:\\stale-user-data',
    }

    const product = bootstrapDesktopProduct({
      application,
      environment,
      isPackaged: false,
      installationDirectory: INSTALLATION_DIRECTORY,
      manifest: {},
      platform: 'win32',
      arch: 'x64',
      preparePath: (path) => { calls.push(`prepare:${path}`) },
    })

    expect(product.kind).toBe('roost')
    if (product.kind !== 'roost') throw new Error('test expected Roost')
    expect(product.paths.dataRoot).toBe(dataRoot)
    expect(calls).toEqual([
      'name:Roost Desktop',
      'app-id:com.roost.desktop',
      `prepare:${win32.join(dataRoot, 'shell')}`,
      `prepare:${win32.join(dataRoot, 'shell', 'session')}`,
      `prepare:${win32.join(dataRoot, 'logs')}`,
      `prepare:${win32.join(dataRoot, 'services', 'roost')}`,
      `path:userData:${win32.join(dataRoot, 'shell')}`,
      `path:sessionData:${win32.join(dataRoot, 'shell', 'session')}`,
      `path:logs:${win32.join(dataRoot, 'logs')}`,
    ])
    expect(environment.DSH_HOME).toBe(win32.join(dataRoot, 'dsh-home'))
    expect(environment.DSH_ROOST_DATA).toBe(win32.join(dataRoot, 'dsh-roost'))
    expect(environment.ROOST_HOME).toBe(win32.join(dataRoot, 'services', 'roost'))
    expect(environment.ROOST_DESKTOP_MANAGED).toBe('1')
    expect(environment.ROOST_DESKTOP_PARENT_ORIGIN).toBe('dsh-app://app')
    expect(environment.DSH_DESKTOP_USER_DATA_DIR).toBe(win32.join(dataRoot, 'shell'))
    expect(environment.dsh_home).toBeUndefined()
    expect(environment.Dsh_Roost_Data).toBeUndefined()
    expect(environment.roost_home).toBeUndefined()
    expect(environment.roost_desktop_managed).toBeUndefined()
    expect(environment.ROOST_DESKTOP_QQ_DIR).toBeUndefined()
    expect(environment.roost_desktop_qq_dir).toBeUndefined()
    expect(environment.roost_desktop_parent_origin).toBeUndefined()
    expect(environment.dsh_desktop_user_data_dir).toBeUndefined()
  })

  it('uses LOCALAPPDATA\\RoostDesktop by default', () => {
    const environment: NodeJS.ProcessEnv = {
      LOCALAPPDATA: 'C:\\Users\\Roost Tester\\AppData\\Local',
    }
    const product = bootstrapDesktopProduct({
      application: mockApplication(),
      environment,
      isPackaged: true,
      installationDirectory: INSTALLATION_DIRECTORY,
      manifest: packagedManifest(),
      platform: 'win32',
      arch: 'x64',
    })

    expect(product.kind).toBe('roost')
    if (product.kind !== 'roost') throw new Error('test expected Roost')
    expect(product.paths.dataRoot).toBe('C:\\Users\\Roost Tester\\AppData\\Local\\RoostDesktop')
  })

  it('rejects an explicit data root overlapping the installation directory', () => {
    expect(() => bootstrapDesktopProduct({
      application: mockApplication(),
      environment: {
        DSH_DESKTOP_PRODUCT: 'roost',
        ROOST_DESKTOP_DATA_ROOT: `${INSTALLATION_DIRECTORY}\\data`,
      },
      isPackaged: false,
      installationDirectory: INSTALLATION_DIRECTORY,
      manifest: {},
      platform: 'win32',
      arch: 'x64',
    })).toThrow('must not overlap')
  })
})

describe('Roost program path and display integration', () => {
  function roostProduct(development: boolean): RoostDesktopProduct {
    const product = bootstrapDesktopProduct({
      application: mockApplication(),
      environment: {
        ...(development ? { DSH_DESKTOP_PRODUCT: 'roost', ROOST_DESKTOP_DATA_ROOT: 'D:\\Roost Test' } : {}),
        LOCALAPPDATA: 'C:\\Users\\Roost Tester\\AppData\\Local',
      },
      isPackaged: !development,
      installationDirectory: INSTALLATION_DIRECTORY,
      manifest: development ? {} : packagedManifest(),
      platform: 'win32',
      arch: 'x64',
    })
    if (product.kind !== 'roost') throw new Error('test expected Roost')
    return product
  }

  it('uses only packaged QQ code even when the launcher supplies development and legacy overrides', () => {
    const environment = {
      DSH_DESKTOP_PRODUCT: 'roost',
      ROOST_DESKTOP_DATA_ROOT: 'D:\\Test Profile',
      ROOST_DESKTOP_SEED_DIR: 'D:\\Test QQ',
      ROOST_DESKTOP_QQ_DIR: 'D:\\Legacy QQ',
      ROOST_DESKTOP_KERNEL_ROOT: 'D:\\Legacy Kernel',
    }
    const resources = win32.join(INSTALLATION_DIRECTORY, 'resources')
    expect(resolveRoostProgramDirectory(roostProduct(false), environment, resources))
      .toBe(win32.join(resources, 'roost-qq'))
    expect(resolveRoostProgramDirectory(roostProduct(true), environment, resources))
      .toBe(environment.ROOST_DESKTOP_SEED_DIR)
  })

  it('requires an explicit development QQ program directory', () => {
    expect(() => resolveRoostProgramDirectory(roostProduct(true), {}, 'C:\\unused')).toThrow('ROOST_DESKTOP_SEED_DIR')
    expect(() => resolveRoostProgramDirectory(
      roostProduct(true),
      { ROOST_DESKTOP_SEED_DIR: 'relative\\roost-qq' },
      'C:\\unused',
    )).toThrow('absolute Windows path')
    expect(resolveRoostProgramDirectory(
      roostProduct(true),
      { ROOST_DESKTOP_SEED_DIR: 'D:\\开发 数据\\roost-qq' },
      'C:\\unused',
    )).toBe('D:\\开发 数据\\roost-qq')
  })

  it('changes only the product token in localized copy', () => {
    expect(desktopProductMessage(roostProduct(false), 'About DeepSeek Harness')).toBe('About Roost Desktop')
    expect(desktopProductMessage({ kind: 'upstream', manifest: {} }, 'About DeepSeek Harness')).toBe('About DeepSeek Harness')
  })

  it('opens Roost directly in the workspace while upstream keeps its welcome decision', () => {
    expect(shouldShowDesktopWelcome(roostProduct(false), true)).toBe(false)
    expect(shouldShowDesktopWelcome({ kind: 'upstream', manifest: {} }, true)).toBe(true)
    expect(shouldShowDesktopWelcome({ kind: 'upstream', manifest: {} }, false)).toBe(false)
  })

  it('uses Roost branding and reports independent and core versions separately', () => {
    expect(desktopWindowTitle(roostProduct(false))).toBe('Roost Desktop')
    expect(desktopWindowTitle({ kind: 'upstream', manifest: {} }, 'Upstream title')).toBe('Upstream title')
    expect(desktopAboutVersion(roostProduct(false), '0.2.3-alpha.3')).toEqual({
      version: '0.1.0-dev.1',
      coreVersion: '0.2.3-alpha.3',
    })
    expect(desktopAboutVersion({ kind: 'upstream', manifest: {} }, '0.2.3-alpha.3'))
      .toEqual({ version: '0.2.3-alpha.3' })
  })
})

describe('Roost profile defaults and migration', () => {
  const requiredRows = [
    'roost',
    'preset-roost-private',
    'preset-roost-social',
    'plugin-manager',
    'mcp-manager',
    'mcp-resources',
    'workspace',
    'workspace-files',
    'workspace-controller',
    'ui-workspace',
    'ui-sidebar-terminal',
    'ui-sidebar-files',
    'ui-user-questions',
    'ui-reference',
    'llm',
    'deepseek-auth',
    'credentials',
    'ui-settings-models',
    'agent',
    'agent-loop',
    'session',
    'ui-approval',
    'jobs',
    'job-controller',
    'schedule',
  ] as const
  const liteDisabledRows = [
    'desktop-product-telemetry',
    'product-analytics',
    'message-feedback',
    'command-feedback',
    'ui-message-feedback',
    'ui-open-in-app',
    'ui-settings-account',
    'ui-account-notifications',
    'remote-connection',
    'mcp-account',
    'ui-connector-account',
    'office-kit',
    'skill-office',
    'ui-sidebar-documentpreview',
    'ui-sidebar-browser',
    'ui-workflow-run',
    'ui-jobs',
    'ui-schedule',
    'creation-recommendations',
    'client-ui-creation-recommendations',
    'plugin-recommendations',
    'client-ui-plugin-recommendations',
  ] as const
  const specialistDisabledRows = [
    'ui-plugin-manager',
    'entry-customization',
    'ui-brand-official',
    'ui-agent-team',
    'ui-subagent',
    'ui-skill',
    'ui-session-panel',
    'ui-goal',
    'ui-agent-preset',
    'ui-settings-session-log',
    'ui-settings-shell',
    'ui-settings-agent-loop',
    'ui-settings-subagent',
    'ui-settings-web-search',
    'ui-plan',
    'ui-trajectory',
    'action-cards',
    'client-ui-action-cards',
    'ui-cordis',
    'ui-deliverables',
  ] as const
  const disabledRows = [...liteDisabledRows, ...specialistDisabledRows] as const

  function temporaryProfile(): string {
    return mkdtempSync(join(tmpdir(), 'roost-profile-'))
  }

  function profileComposition(profile: string, extraEntries: EntryOptions[] = []): EntryOptions[] {
    const patches = loadOptionalPatches('roost-product-test', join(profile, 'cordis.patch.yml'))
    if (patches === undefined) throw new Error('test profile patches were not loaded')
    const harnessRoot = join(import.meta.dirname, '../../..')
    const base = loadOverlayPatches('roost-product-test',
      join(harnessRoot, 'packages/bundle/base/cordis.patch.yml'))
    const web = loadOverlayPatches('roost-product-test',
      join(harnessRoot, 'packages/bundle/web-app/cordis.patch.yml'))
    const roost = loadOverlayPatches('roost-product-test',
      join(harnessRoot, '../dsh-roost/cordis.patch.yml'))
    return composeEntries([base, web, roost, [{ insert: extraEntries }], patches])
  }

  function expectProfileComposition(profile: string): void {
    const effective = profileComposition(profile)
    const entries = new Map(effective.map(entry => [entry.id, entry]))
    for (const id of requiredRows) {
      expect(entries.has(id), `${id} must exist in the Desktop composition`).toBe(true)
      expect(entries.get(id)?.disabled, `${id} must remain enabled`).not.toBe(true)
    }
    for (const id of disabledRows) {
      expect(entries.has(id), `${id} must exist in the Desktop composition`).toBe(true)
      expect(entries.get(id)?.disabled, `${id} must be disabled`).toBe(true)
    }
    for (const preset of ['preset-roost-private', 'preset-roost-social']) {
      const configured = JSON.stringify(entries.get(preset)?.config)
      expect(configured, `${preset} must retain Roost filesystem tools`).toContain('"id":"tool-fs"')
      expect(configured, `${preset} must retain Roost PowerShell tools`).toContain('"id":"tool-pwsh"')
    }
  }

  it('creates visible settings and the lite profile for a new Roost profile', () => {
    const profile = temporaryProfile()
    try {
      const original = '# profile header\n[]\n'
      writeFileSync(join(profile, 'cordis.patch.yml'), original)
      expect(applyRoostProfileDefaults(profile)).toBe(true)
      const patch = readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')
      expect(patch).toContain('# profile header')
      expect(patch).toContain('- id: ui-settings\n  config:\n    enabled: true')
      expect(patch).toContain('step: done')
      expect(patch).toContain('completion: skipped')
      expect(patch).toContain('developerTools: true')
      expect(patch).toContain('# Roost Desktop lite profile v1')
      expect(patch).toContain('- id: office-kit\n  disabled: true')
      expect(patch).toContain('# Roost Desktop specialist profile v1')
      expect(patch).toContain('- id: ui-plugin-manager\n  disabled: true')
      expect(patch).toContain('- id: entry-customization\n  disabled: true')
      expect(patch).toContain('- id: ui-brand-official\n  disabled: true')
      expect(patch).toContain('# Roost Desktop workspace profile v1')
      expect(patch).toContain(
        "- id: workspace-controller\n  config:\n    documentsDirectory: !!js dshHomePath('workspaces')",
      )
      expect(readFileSync(join(profile, 'cordis.patch.yml.roost-v1.bak'), 'utf8')).toBe(original)
      expect(existsSync(join(profile, 'roost-profile-ui-v1.json'))).toBe(true)
      expect(existsSync(join(profile, 'roost-profile-lite-v1.json'))).toBe(true)
      expect(existsSync(join(profile, 'roost-profile-specialist-v1.json'))).toBe(true)
      expect(existsSync(join(profile, 'roost-profile-workspace-v1.json'))).toBe(true)
      expect(existsSync(join(profile, 'cordis.patch.yml.roost-lite-v1.bak'))).toBe(true)
      const specialistBackup = readFileSync(join(profile, 'cordis.patch.yml.roost-specialist-v1.bak'), 'utf8')
      expect(specialistBackup).toContain('# Roost Desktop lite profile v1')
      expect(specialistBackup).not.toContain('# Roost Desktop specialist profile v1')
      expect(readFileSync(join(profile, 'cordis.patch.yml.roost-workspace-v1.bak'), 'utf8'))
        .toContain('# Roost Desktop specialist profile v1')
      expect(readdirSync(profile).filter(name => name.endsWith('.tmp'))).toEqual([])
      expectProfileComposition(profile)
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  })

  it('migrates a dev.0 profile once by id without requiring names and preserves user patches', () => {
    const profile = temporaryProfile()
    try {
      const original = `# retained user profile
- id: agent-default-model
  config:
    provider: deepseek-account
    model: deepseek-flash
- id: qq-config
  config:
    account: "123456"
- id: persona
  config:
    name: "Roost owner"
- id: ui-settings-account
  config:
    version: 1
    step: done
    purpose: null
    process: standard
    completion: skipped
    usage: compact
    developerTools: false
- id: ui-settings
  config:
    enabled: false
`
      const patchPath = join(profile, 'cordis.patch.yml')
      writeFileSync(patchPath, original)

      expect(applyRoostProfileDefaults(profile)).toBe(true)
      const firstMigration = readFileSync(patchPath, 'utf8')
      expect(firstMigration.startsWith(original)).toBe(true)
      expect(firstMigration).toContain('provider: deepseek-account')
      expect(firstMigration).toContain('account: "123456"')
      expect(firstMigration).toContain('name: "Roost owner"')
      expect(firstMigration).toContain('- id: ui-settings\n  config:\n    enabled: true')
      expect(firstMigration).toContain('step: done')
      expect(firstMigration).toContain('completion: skipped')
      expect(firstMigration).toContain('developerTools: true')
      expect(readFileSync(`${patchPath}.roost-v1.bak`, 'utf8')).toBe(original)
      expect(firstMigration).toContain('# Roost Desktop lite profile v1')
      const liteBackup = readFileSync(`${patchPath}.roost-lite-v1.bak`, 'utf8')
      expect(liteBackup).toContain('- id: ui-settings')
      expect(liteBackup).not.toContain('# Roost Desktop lite profile v1')
      const specialistBackup = readFileSync(`${patchPath}.roost-specialist-v1.bak`, 'utf8')
      expect(specialistBackup).toContain('# Roost Desktop lite profile v1')
      expect(specialistBackup).not.toContain('# Roost Desktop specialist profile v1')
      expect(existsSync(join(profile, 'roost-profile-ui-v1.json'))).toBe(true)
      expect(existsSync(join(profile, 'roost-profile-lite-v1.json'))).toBe(true)
      expect(existsSync(join(profile, 'roost-profile-specialist-v1.json'))).toBe(true)

      const effective = profileComposition(profile, [
        { id: 'qq-config', name: 'dsh-roost', config: { account: 'original' } },
        { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { name: 'original' } },
      ])
      expect(effective.find(entry => entry.id === 'agent-default-model')?.config).toEqual({
        provider: 'deepseek-account',
        model: 'deepseek-flash',
      })
      expect(effective.find(entry => entry.id === 'qq-config')?.config).toEqual({ account: '123456' })
      expect(effective.find(entry => entry.id === 'persona')?.config).toEqual({ name: 'Roost owner' })
      expect(effective.find(entry => entry.id === 'ui-settings')?.config).toEqual({ enabled: true })
      expect(effective.find(entry => entry.id === 'ui-settings-account')?.config).toMatchObject({
        step: 'done',
        completion: 'skipped',
        developerTools: true,
      })
      expect(effective.find(entry => entry.id === 'ui-settings-account')?.disabled).toBe(true)
      expectProfileComposition(profile)

      expect(applyRoostProfileDefaults(profile)).toBe(false)
      expect(readFileSync(patchPath, 'utf8')).toBe(firstMigration)
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  })

  it('adds the lite and specialist migrations after ui-v1 while preserving existing user patches', () => {
    const profile = temporaryProfile()
    try {
      const original = `- id: agent-default-model
  config:
    provider: user-provider
    model: user-model
- id: persona
  config:
    name: retained-persona
- id: user-plugin
  name: user-plugin
  disabled: false
`
      const patchPath = join(profile, 'cordis.patch.yml')
      writeFileSync(patchPath, original)
      writeFileSync(join(profile, 'roost-profile-ui-v1.json'), '{}\n')

      expect(applyRoostProfileDefaults(profile)).toBe(true)
      expect(readFileSync(patchPath, 'utf8').startsWith(original)).toBe(true)
      expect(existsSync(`${patchPath}.roost-v1.bak`)).toBe(false)
      expect(readFileSync(`${patchPath}.roost-lite-v1.bak`, 'utf8')).toBe(original)
      expect(readFileSync(`${patchPath}.roost-specialist-v1.bak`, 'utf8')).toContain('# Roost Desktop lite profile v1')
      expect(existsSync(join(profile, 'roost-profile-lite-v1.json'))).toBe(true)
      expect(existsSync(join(profile, 'roost-profile-specialist-v1.json'))).toBe(true)

      const effective = profileComposition(profile, [
        { id: 'persona', name: 'persona', config: { name: 'original' } },
        { id: 'user-plugin', name: 'user-plugin', disabled: true },
      ])
      expect(effective.find(entry => entry.id === 'agent-default-model')?.config).toEqual({
        provider: 'user-provider',
        model: 'user-model',
      })
      expect(effective.find(entry => entry.id === 'persona')?.config).toEqual({ name: 'retained-persona' })
      expect(effective.find(entry => entry.id === 'user-plugin')?.disabled).toBe(false)
      expectProfileComposition(profile)
      expect(applyRoostProfileDefaults(profile)).toBe(false)
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  })

  it('adds the managed workspace root to a profile with all earlier Roost markers', () => {
    const profile = temporaryProfile()
    try {
      const original = `# retained user patch
- id: persona
  config:
    name: retained
`
      const patchPath = join(profile, 'cordis.patch.yml')
      writeFileSync(patchPath, original)
      for (const marker of [
        'roost-profile-ui-v1.json',
        'roost-profile-lite-v1.json',
        'roost-profile-specialist-v1.json',
      ]) {
        writeFileSync(join(profile, marker), '{}\n')
      }

      expect(applyRoostProfileDefaults(profile)).toBe(true)
      const migrated = readFileSync(patchPath, 'utf8')
      expect(migrated.startsWith(original)).toBe(true)
      expect(migrated).toContain('# Roost Desktop workspace profile v1')
      expect(migrated).not.toContain('# Roost Desktop lite profile v1')
      expect(migrated).not.toContain('# Roost Desktop specialist profile v1')
      expect(existsSync(join(profile, 'roost-profile-workspace-v1.json'))).toBe(true)
      expect(readFileSync(`${patchPath}.roost-workspace-v1.bak`, 'utf8')).toBe(original)

      expect(applyRoostProfileDefaults(profile)).toBe(false)
      expect(readFileSync(patchPath, 'utf8')).toBe(migrated)
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  })

  it('probes the installation, quotes a new workspace path and keeps previously recorded profiles', () => {
    const base = mkdtempSync(join(tmpdir(), 'Roost # 工作区-'))
    try {
      const root = installationWorkspaces(base)
      expect(root).toBe(join(base, 'workspaces'))
      expect(readdirSync(root!)).toEqual([])
      const profile = join(base, 'profile')
      mkdirSync(profile)
      applyRoostProfileDefaults(profile, root)
      const patch = join(profile, 'cordis.patch.yml')
      const config = loadOptionalPatches('desktop-product: roost', patch)?.find(row => row.id === 'workspace-controller')
      expect(config?.config).toEqual({ documentsDirectory: root })
      const content = readFileSync(patch, 'utf8')
      expect(applyRoostProfileDefaults(profile, join(base, 'another'))).toBe(false)
      expect(readFileSync(patch, 'utf8')).toBe(content)
      writeFileSync(join(root!, 'Roost-QQ'), 'occupied')
      expect(installationWorkspaces(base)).toBeUndefined()
      expect(readFileSync(join(root!, 'Roost-QQ'), 'utf8')).toBe('occupied')
    } finally { rmSync(base, { recursive: true, force: true }) }
  })

  it('preserves an explicit workspace-controller config while recording the skipped default', () => {
    const profile = temporaryProfile()
    try {
      const original = `- id: workspace-controller
  config:
    documentsDirectory: D:/Roost Workspaces
`
      const patchPath = join(profile, 'cordis.patch.yml')
      writeFileSync(patchPath, original)
      for (const marker of [
        'roost-profile-ui-v1.json',
        'roost-profile-lite-v1.json',
        'roost-profile-specialist-v1.json',
      ]) {
        writeFileSync(join(profile, marker), '{}\n')
      }

      expect(applyRoostProfileDefaults(profile)).toBe(true)
      expect(readFileSync(patchPath, 'utf8')).toBe(original)
      expect(loadOptionalPatches('roost-product-test', patchPath)).toEqual([{
        id: 'workspace-controller',
        config: { documentsDirectory: 'D:/Roost Workspaces' },
      }])
      expect(JSON.parse(readFileSync(join(profile, 'roost-profile-workspace-v1.json'), 'utf8')))
        .toMatchObject({ declaration: 'desktop-workspace-root', defaultApplied: false })
      expect(applyRoostProfileDefaults(profile)).toBe(false)
      expect(readFileSync(patchPath, 'utf8')).toBe(original)
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  })

  it.each([false, true])('loads the managed workspace through the real Loader (installation=%s)', async (installed) => {
    const profile = mkdtempSync(join(process.cwd(), '.roost-product-workspace-loader-'))
    try {
      const dshHome = join(profile, 'E-drive', 'dsh-home')
      vi.stubEnv('DSH_HOME', dshHome)
      writeFileSync(join(profile, 'cordis.patch.yml'), '[]\n')
      const workspaceRoot = installed ? installationWorkspaces(profile) : undefined
      if (installed) expect(workspaceRoot).toBe(join(profile, 'workspaces'))
      expect(applyRoostProfileDefaults(profile, workspaceRoot)).toBe(true)

      const patches = loadOptionalPatches('roost-product-test', join(profile, 'cordis.patch.yml'))
      if (patches === undefined) throw new Error('test profile patches were not loaded')
      const harnessRoot = join(import.meta.dirname, '../../..')
      const controllerUrl = pathToFileURL(join(
        harnessRoot,
        'packages/api/workspace-controller/lib/types/index.js',
      )).href
      const controllerBase = [{ insert: [{ id: 'workspace-controller', name: controllerUrl }] }]
      const configured = composeEntries([controllerBase, patches])
        .find(entry => entry.id === 'workspace-controller')
      expect(configured?.config).toEqual({
        documentsDirectory: workspaceRoot ?? { __jsExpr: "dshHomePath('workspaces')" },
      })

      const basePath = join(profile, 'base.yml')
      writeFileSync(basePath, `- id: workspace-controller\n  name: ${JSON.stringify(controllerUrl)}\n`)
      const configPath = join(profile, 'cordis.yml')
      writeFileSync(configPath, renderConfigDump(
        'roost-product-test',
        basePath,
        [{ label: 'Roost profile', patches }],
        () => {},
      ))

      let resolvedDirectory: string | undefined
      let ctx: Awaited<ReturnType<typeof boot>> | undefined
      try {
        ctx = await boot('roost-product-test', configPath, undefined, (host) => {
          host.provide('remoteAccess', {} as never)
          host.provide('typert', {
            lookups: { configure: () => () => {} },
            contexts: { configureHost: () => () => {} },
            resources: { register: () => () => {} },
          } as never)
          host.provide('workspaceRegistry', {
            list: () => [],
            archivedSessionIds: [],
            pinnedSessionIds: [],
            initializeDefault: async (resolve: () => Promise<string>) => {
              resolvedDirectory = await resolve()
              mkdirSync(resolvedDirectory, { recursive: true })
              return undefined
            },
          } as never)
        })
        await ctx.workspaceController.initializeDefault(new AbortController().signal)

        const expected = join(workspaceRoot ?? join(dshHome, 'workspaces'), 'deepseek-harness', 'default-workspace')
        expect(resolvedDirectory).toBe(expected)
        expect(existsSync(expected)).toBe(true)
      } finally {
        await ctx?.fiber.dispose()
      }
    } finally {
      vi.unstubAllEnvs()
      rmSync(profile, { recursive: true, force: true })
    }
  })

  it('upgrades an existing lite-v1 profile once while retaining its marker, model, and user plugin patches', () => {
    const profile = temporaryProfile()
    try {
      const original = `# retained lite profile
- id: agent-default-model
  config:
    provider: user-provider
    model: user-model
- id: user-plugin
  config:
    enabled: true
- id: ui-plugin-manager
  disabled: false
# Roost Desktop lite profile v1: keep core sessions, workspace, models, and plugins.
${liteDisabledRows.map(id => `- id: ${id}
  disabled: true`).join('\n')}
`
      const patchPath = join(profile, 'cordis.patch.yml')
      const liteMarker = `${JSON.stringify({
        schemaVersion: 1,
        product: 'roost',
        declaration: 'desktop-lite-profile',
      }, undefined, 2)}\n`
      writeFileSync(patchPath, original)
      writeFileSync(join(profile, 'roost-profile-ui-v1.json'), '{}\n')
      writeFileSync(join(profile, 'roost-profile-lite-v1.json'), liteMarker)

      expect(applyRoostProfileDefaults(profile)).toBe(true)
      const migrated = readFileSync(patchPath, 'utf8')
      expect(migrated.startsWith(original)).toBe(true)
      expect(migrated).toContain('# Roost Desktop specialist profile v1')
      expect(readFileSync(join(profile, 'roost-profile-lite-v1.json'), 'utf8')).toBe(liteMarker)
      expect(existsSync(join(profile, 'roost-profile-specialist-v1.json'))).toBe(true)
      expect(readFileSync(`${patchPath}.roost-specialist-v1.bak`, 'utf8')).toBe(original)
      expect(existsSync(`${patchPath}.roost-lite-v1.bak`)).toBe(false)

      const effective = profileComposition(profile, [{ id: 'user-plugin', name: 'user-plugin' }])
      expect(effective.find(entry => entry.id === 'agent-default-model')?.config).toEqual({
        provider: 'user-provider',
        model: 'user-model',
      })
      expect(effective.find(entry => entry.id === 'user-plugin')?.config).toEqual({ enabled: true })
      expect(effective.find(entry => entry.id === 'ui-plugin-manager')?.disabled).toBe(true)
      expectProfileComposition(profile)

      expect(applyRoostProfileDefaults(profile)).toBe(false)
      expect(readFileSync(patchPath, 'utf8')).toBe(migrated)
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  })

  it('does not overwrite an existing specialist backup', () => {
    const profile = temporaryProfile()
    try {
      const patchPath = join(profile, 'cordis.patch.yml')
      const source = '- id: persona\n  config:\n    name: retained\n'
      const backup = 'existing specialist backup\n'
      writeFileSync(patchPath, source)
      writeFileSync(`${patchPath}.roost-specialist-v1.bak`, backup)

      expect(applyRoostProfileDefaults(profile)).toBe(true)
      expect(readFileSync(`${patchPath}.roost-specialist-v1.bak`, 'utf8')).toBe(backup)
      expect(readFileSync(patchPath, 'utf8')).toContain('# Roost Desktop specialist profile v1')
      expect(existsSync(join(profile, 'roost-profile-specialist-v1.json'))).toBe(true)
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  })

  it.each([
    ['flow-style array', '[{ id: legacy, disabled: false }]\n'],
    ['document start marker', '---\n- id: legacy\n  disabled: false\n'],
  ])('rejects an unsafe %s without changing the profile patch', (_name, source) => {
    const profile = temporaryProfile()
    try {
      const patchPath = join(profile, 'cordis.patch.yml')
      writeFileSync(patchPath, source)
      expect(() => applyRoostProfileDefaults(profile)).toThrow()
      expect(readFileSync(patchPath, 'utf8')).toBe(source)
      expect(existsSync(join(profile, 'roost-profile-ui-v1.json'))).toBe(false)
      expect(existsSync(join(profile, 'roost-profile-lite-v1.json'))).toBe(false)
      expect(existsSync(join(profile, 'roost-profile-specialist-v1.json'))).toBe(false)
      expect(existsSync(`${patchPath}.roost-v1.bak`)).toBe(false)
      expect(existsSync(`${patchPath}.roost-lite-v1.bak`)).toBe(false)
      expect(existsSync(`${patchPath}.roost-specialist-v1.bak`)).toBe(false)
    } finally {
      rmSync(profile, { recursive: true, force: true })
    }
  })
})
