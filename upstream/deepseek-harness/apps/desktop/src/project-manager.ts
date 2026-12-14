/** Desktop profile initialization and native recovery. */

import {
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  closeSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  DESKTOP_HOST_PACKAGE,
  desktopCorePackageOverrides,
  verifyDesktopCorePackageSet,
} from './core-package-set.ts'
import type { DesktopPaths } from './paths.ts'
import type { DesktopRelease } from './release.ts'
import { readDesktopRuntime } from './runtime-tree.ts'
import { initProfile, loadOptionalPatches, removeLinkProjections, sanitizeProfile } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES, type ProfileTemplate } from '@deepseek-ai/dsh-official-bundles'

const PROJECT_NAME = '@deepseek-ai/dsh-desktop-runtime'
const DSH_PACKAGE = '@deepseek-ai/dsh'
const CORE_BUILD_PACKAGE = '@deepseek-ai/dsh-subprocess-local'
const ROOST_BUNDLE = 'dsh-roost'
const ROOST_PROFILE_UI_MIGRATION = 'roost-profile-ui-v1.json'
const ROOST_PROFILE_LITE_MIGRATION = 'roost-profile-lite-v1.json'
const ROOST_PROFILE_SPECIALIST_MIGRATION = 'roost-profile-specialist-v1.json'
const ROOST_PROFILE_WORKSPACE_MIGRATION = 'roost-profile-workspace-v1.json'
const WEB_PROFILE = PROFILE_TEMPLATES.web as ProfileTemplate
const WORKSPACE_SETTINGS = 'nodeLinker: hoisted\nautoInstallPeers: false\n'
function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, undefined, 2)}\n`, { mode: 0o600 })
}

function workspaceFile(overrides: Readonly<Record<string, string>> = {}): string {
  const entries = Object.entries(overrides).sort(([left], [right]) => left.localeCompare(right))
  const overrideSection = entries.length === 0
    ? ''
    : `overrides:\n${entries.map(([name, spec]) => `  ${JSON.stringify(name)}: ${JSON.stringify(spec)}`).join('\n')}\n`
  if (entries.length === 0) return `packages:\n  - .\n\n${WORKSPACE_SETTINGS}`
  const coreBuildSpec = overrides[CORE_BUILD_PACKAGE]
  const coreBuildKey = coreBuildSpec === undefined
    ? CORE_BUILD_PACKAGE
    : `${CORE_BUILD_PACKAGE}@${coreBuildSpec.replace('file:./', 'file:')}`
  return `packages:\n  - .\n\n${overrideSection}${WORKSPACE_SETTINGS}allowBuilds:\n  node-pty: true\n  koffi: true\n  fs-ext: true\n  ${JSON.stringify(coreBuildKey)}: true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`
}

function migrateProfileSettings(projectDir: string): void {
  const path = join(projectDir, 'pnpm-workspace.yaml')
  if (!existsSync(path)) return
  const legacy = `packages:\n  - .\n\n${WORKSPACE_SETTINGS}strictDepBuilds: true\nallowBuilds:\n  node-pty: true\n  koffi: true\n  fs-ext: true\n  "${CORE_BUILD_PACKAGE}": true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`
  if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') === legacy) {
    writeFileSync(path, workspaceFile())
  }
}

const ROOST_PROFILE_UI_PATCHES = `- id: ui-settings
  config:
    enabled: true
- id: ui-settings-account
  config:
    version: 1
    step: done
    purpose: null
    process: standard
    completion: skipped
    usage: compact
    developerTools: true
`

const ROOST_PROFILE_LITE_DISABLED_ROWS = [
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

const ROOST_PROFILE_LITE_PATCHES = `# Roost Desktop lite profile v1: keep core sessions, workspace, models, and plugins.
${ROOST_PROFILE_LITE_DISABLED_ROWS.map(id => `- id: ${id}
  disabled: true`).join('\n')}
`

const ROOST_PROFILE_SPECIALIST_DISABLED_ROWS = [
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

const ROOST_PROFILE_SPECIALIST_PATCHES = `# Roost Desktop specialist profile v1: retain workspace, sessions, model access, approvals, and plugin backends.
${ROOST_PROFILE_SPECIALIST_DISABLED_ROWS.map(id => `- id: ${id}
  disabled: true`).join('\n')}
`

const ROOST_PROFILE_WORKSPACE_PATCHES = `# Roost Desktop workspace profile v1: keep first-use creation inside the managed data root.
- id: workspace-controller
  config:
    documentsDirectory: !!js dshHomePath('workspaces')
`

/** Probe only the dedicated workspace subtree. Never move settings or credentials here. */
export function installationWorkspaces(installation: string): string | undefined {
  try {
    const base = realpathSync.native(installation)
    if (base.toLowerCase() !== resolve(installation).toLowerCase()) return undefined
    const root = join(base, 'workspaces')
    mkdirSync(root, { recursive: true })
    for (const path of [root, join(root, 'deepseek-harness'), join(root, 'deepseek-harness', 'default-workspace'), join(root, 'Roost-QQ')]) {
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (stat === undefined) continue
      if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync.native(path).toLowerCase() !== path.toLowerCase()) return undefined
      const probe = join(path, '.roost-write-' + randomUUID())
      closeSync(openSync(probe, 'wx', 0o600))
      unlinkSync(probe)
    }
    return root
  } catch {
    return undefined
  }
}

interface RoostProfileMigration {
  readonly marker: string
  readonly backupSuffix: string
  readonly patches: string
  readonly declaration: string
}

const ROOST_PROFILE_MIGRATIONS: readonly RoostProfileMigration[] = [
  {
    marker: ROOST_PROFILE_UI_MIGRATION,
    backupSuffix: '.roost-v1.bak',
    patches: ROOST_PROFILE_UI_PATCHES,
    declaration: 'workspace-settings',
  },
  {
    marker: ROOST_PROFILE_LITE_MIGRATION,
    backupSuffix: '.roost-lite-v1.bak',
    patches: ROOST_PROFILE_LITE_PATCHES,
    declaration: 'desktop-lite-profile',
  },
  {
    marker: ROOST_PROFILE_SPECIALIST_MIGRATION,
    backupSuffix: '.roost-specialist-v1.bak',
    patches: ROOST_PROFILE_SPECIALIST_PATCHES,
    declaration: 'desktop-specialist-profile',
  },
  {
    marker: ROOST_PROFILE_WORKSPACE_MIGRATION,
    backupSuffix: '.roost-workspace-v1.bak',
    patches: ROOST_PROFILE_WORKSPACE_PATCHES,
    declaration: 'desktop-workspace-root',
  },
]

function hasExplicitWorkspaceControllerConfig(
  patches: readonly { readonly id?: string; readonly config?: unknown }[],
): boolean {
  return patches.some(patch => patch.id === 'workspace-controller' && patch.config !== undefined)
}

function appendRoostProfilePatches(source: string, patchesValue: string): string {
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const patches = patchesValue.replaceAll('\n', newline)
  const withoutComments = source.replace(/^[ \t]*#[^\r\n]*(?:\r?\n|$)/gm, '').trim()
  if (withoutComments === '') return patches
  if (withoutComments === '[]') {
    return source.replace(/\[\][ \t]*(?=\r?\n|$)/, patches.trimEnd()) + newline
  }
  return `${source}${source.endsWith('\n') ? '' : newline}${patches}`
}

function writeDurableAtomic(path: string, content: string, validate?: (temporaryPath: string) => void): void {
  const temporaryPath = join(dirname(path), `.${basename(path)}.${String(process.pid)}.${String(Date.now())}.tmp`)
  let descriptor: number | undefined
  try {
    descriptor = openSync(temporaryPath, 'wx', 0o600)
    const bytes = Buffer.from(content)
    let offset = 0
    while (offset < bytes.length) offset += writeSync(descriptor, bytes, offset, bytes.length - offset)
    fsyncSync(descriptor)
    closeSync(descriptor)
    descriptor = undefined
    validate?.(temporaryPath)
    renameSync(temporaryPath, path)
  } catch (error) {
    if (descriptor !== undefined) closeSync(descriptor)
    if (existsSync(temporaryPath)) unlinkSync(temporaryPath)
    throw error
  }
}

function validateRoostPatchBase(patchPath: string, source: string): void {
  if (existsSync(patchPath)) loadOptionalPatches('desktop-product: roost', patchPath)
  const visible = source.replace(/^[ \t]*#[^\r\n]*(?:\r?\n|$)/gm, '').trim()
  if (visible.startsWith('---') || /(?:^|\r?\n)[ \t]*\.\.\.[ \t]*(?:\r?\n)?$/.test(source)) {
    throw new Error('desktop product: cannot append Roost profile defaults to a YAML document with document markers')
  }
  if (visible.startsWith('[') && visible !== '[]') {
    throw new Error('desktop product: cannot append Roost profile defaults to a flow-style profile patch array')
  }
  if (visible !== '' && visible !== '[]' && !visible.startsWith('-')) {
    throw new Error('desktop product: profile patch must be a YAML array before adding Roost defaults')
  }
}

/**
 * Apply durable Roost profile migrations without rewriting existing user patches.
 * Each migration has its own marker and backup so existing profiles receive later
 * product declarations after an earlier migration has already completed.
 * @param projectDir - Desktop profile directory.
 * @returns Whether at least one migration was added.
 */
export function applyRoostProfileDefaults(projectDir: string, workspaceRoot?: string): boolean {
  const patchPath = join(projectDir, 'cordis.patch.yml')
  let applied = false
  for (const migration of ROOST_PROFILE_MIGRATIONS) {
    const marker = join(projectDir, migration.marker)
    if (existsSync(marker)) continue

    const source = existsSync(patchPath) ? readFileSync(patchPath, 'utf8') : ''
    validateRoostPatchBase(patchPath, source)
    if (migration.marker === ROOST_PROFILE_WORKSPACE_MIGRATION) {
      const existing = existsSync(patchPath)
        ? loadOptionalPatches('desktop-product: roost', patchPath) ?? []
        : []
      if (hasExplicitWorkspaceControllerConfig(existing)) {
        // A profile patch replaces the controller config wholesale, so any explicit row is user-owned.
        writeDurableAtomic(marker, `${JSON.stringify({
          schemaVersion: 1,
          product: 'roost',
          declaration: migration.declaration,
          defaultApplied: false,
        }, undefined, 2)}\n`)
        applied = true
        continue
      }
    }
    const backup = `${patchPath}${migration.backupSuffix}`
    if (!existsSync(backup)) writeDurableAtomic(backup, source)
    const patches = migration.marker === ROOST_PROFILE_WORKSPACE_MIGRATION && workspaceRoot !== undefined
      ? '# Roost Desktop workspace profile v1: first use under the installation directory.\n'
        + '- id: workspace-controller\n  config:\n    documentsDirectory: ' + JSON.stringify(workspaceRoot) + '\n'
      : migration.patches
    writeDurableAtomic(patchPath, appendRoostProfilePatches(source, patches), (temporaryPath) => {
      loadOptionalPatches('desktop-product: roost', temporaryPath)
    })

    writeDurableAtomic(marker, `${JSON.stringify({
      schemaVersion: 1,
      product: 'roost',
      declaration: migration.declaration,
      ...(migration.marker === ROOST_PROFILE_WORKSPACE_MIGRATION ? { defaultApplied: true } : {}),
    }, undefined, 2)}\n`)
    applied = true
  }
  return applied
}

/** Initializes the Desktop profile and disables third-party bundles during recovery. */
export class DesktopProjectManager {
  /**
   * @param paths - Electron-owned package state and reserved desktop profile paths.
   * @param runtime - location of the bundled application runtime.
   */
  constructor(
    readonly paths: DesktopPaths,
    readonly runtime: { readonly dsh: string },
  ) {}

  /**
   * Back up the profile patch and disable third-party bundles without loading application resources.
   * The caller must stop the Host first.
   * @returns Backup path after the locked profile write, or undefined if the patch was absent.
   */
  async disableAllPlugins(): Promise<string | undefined> {
    return this.withLock(() => sanitizeProfile('dsh', this.paths.profile, WEB_PROFILE.bundles))
  }

  /**
   * Load application metadata and prepare the external plugin profile without installing packages.
   * @param isRoost - Apply Roost's one-time product profile declarations after profile initialization.
   */
  async applyRelease(isRoost = false): Promise<void> {
    await this.withLock(() => {
      // Validation only: an unreadable or mismatched runtime descriptor stops preparation before the Host starts.
      const runtime = readDesktopRuntime(this.runtime.dsh)
      migrateProfileSettings(this.paths.profile)
      createPluginProfile(this.paths.profile,
        runtime.sharedPackages.some(shared => shared.name === ROOST_BUNDLE) ? [ROOST_BUNDLE] : [])
      if (isRoost) applyRoostProfileDefaults(this.paths.profile, process.env.ROOST_DESKTOP_WORKSPACE_ROOT)
      removeLinkProjections(this.paths.profile)
    })
  }

  private async withLock<T>(operation: () => T | Promise<T>): Promise<T> {
    mkdirSync(this.paths.profile, { recursive: true, mode: 0o700 })
    const lockPath = join(realpathSync(this.paths.profile), 'lock')
    let descriptor: number
    try {
      descriptor = openSync(lockPath, 'wx', 0o600)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        const lock = lstatSync(lockPath)
        if (lock.isSymbolicLink() || !lock.isFile()) {
          throw new Error('desktop project: profile lock is not a regular file')
        }
        const owner = Number.parseInt(readFileSync(lockPath, 'utf8').trim(), 10)
        let active = !Number.isSafeInteger(owner) || owner <= 0
        if (!active) {
          try {
            process.kill(owner, 0)
            active = true
          } catch (signalError) {
            active = (signalError as NodeJS.ErrnoException).code !== 'ESRCH'
          }
        }
        if (active) throw new Error('desktop project: another profile operation is active')
        unlinkSync(lockPath)
        descriptor = openSync(lockPath, 'wx', 0o600)
      } else {
        throw error
      }
    }
    try {
      writeSync(descriptor, `${String(process.pid)}\n`)
      fsyncSync(descriptor)
      return await operation()
    } finally {
      closeSync(descriptor)
      unlinkSync(lockPath)
    }
  }
}

/**
 * Create build-only project metadata for materializing the signed runtime.
 * @param projectDir - Build project containing the verified package set.
 * @param release - Release whose version the package set must match.
 */
export function createRuntimeProjectMetadata(projectDir: string, release: DesktopRelease): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const packageSet = verifyDesktopCorePackageSet(projectDir, release.version)
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: desktopCorePackageOverrides(packageSet),
    dsh: {
      profile: {
        bundles: [
          ...WEB_PROFILE.bundles,
          ...packageSet.packages.some(entry => entry.name === ROOST_BUNDLE) ? [ROOST_BUNDLE] : [],
        ],
      },
    },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(
    join(projectDir, 'pnpm-workspace.yaml'),
    workspaceFile(desktopCorePackageOverrides(packageSet)),
    { mode: 0o600 },
  )
}

/**
 * Create metadata for the unpackaged development project that links the current workspace.
 * @param projectDir - Disposable development profile directory.
 * @param release - Release identity shared by the linked CLI package and Electron shell.
 */
export function createDevelopmentProjectMetadata(projectDir: string, release: DesktopRelease): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: {
      [DSH_PACKAGE]: release.version,
      [DESKTOP_HOST_PACKAGE]: release.version,
    },
    dsh: { profile: { bundles: [...WEB_PROFILE.bundles] } },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(join(projectDir, 'pnpm-workspace.yaml'), workspaceFile(), { mode: 0o600 })
}

/**
 * Create the first external plugin profile without running a package manager.
 * @param projectDir - Desktop profile directory.
 * @param additionalBundles - Runtime packages that the installation also selects as bundles.
 */
export function createPluginProfile(projectDir: string, additionalBundles: readonly string[] = []): void {
  initProfile(projectDir, [...new Set([...WEB_PROFILE.bundles, ...additionalBundles])])
}
