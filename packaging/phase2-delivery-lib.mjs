/** Shared, non-mutating checks for the Roost Desktop Phase 2 delivery candidate. */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, sep } from 'node:path'

export const PHASE2_PRODUCT_RELEASE = '0.2.0-beta.1'
export const BASELINE_CLIENT_SHA256 =
  '65152a19bce130f4272e53240bd802b33e360ad8aad86f64cced7bd2631b513c'

// The desktop 1.5 merge changes turn handling and provider selection. Pin the integrated sources alongside the original agent-loop checks.
export const DESKTOP_RUNTIME_FILES = Object.freeze([
  Object.freeze({
    source: 'upstream/dsh-roost/src/turn.js',
    expectedSha256: '2d9fe32293c18fe312be56951612e7d05fb9700c22fe11f82fc17099a6ea9e54',
  }),
  Object.freeze({
    source: 'upstream/dsh-roost/src/model-pick.js',
    expectedSha256: '2ed00856fa6c0d100b659b3891d012ffaf6c86b7c2cc3e3ed0ce4b1ccb6a9bcf',
  }),
  Object.freeze({
    source: 'upstream/deepseek-harness/packages/core/agent/src/runtime-types.ts',
    expectedSha256: '9ed1709761f56c05145fc1c3464af7670306161cdf498198cda5ad04068f2161',
  }),
  Object.freeze({
    source: 'upstream/deepseek-harness/packages/core/agent-loop/src/agent.ts',
    expectedSha256: '5929aa7cb62a96115cb8588965f07c4422c8491f8d4648a24b1f3bbf81f24867',
  }),
  Object.freeze({
    source: 'upstream/deepseek-harness/packages/core/agent-loop/lib/index.js',
    expectedSha256: 'd9ddd9a8abe78dd46bc40380431d5a34bd73a012d201d950fa8c91ec7bd64aab',
  }),
])

export const PACKAGED_SOURCE_FILES = Object.freeze([
  Object.freeze({
    role: 'phase2-client',
    source: 'upstream/dsh-roost/client/client.js',
    asar: 'dsh/node_modules/dsh-roost/client/client.js',
  }),
  Object.freeze({
    role: 'host',
    source: 'upstream/dsh-roost/src/host.js',
    asar: 'dsh/node_modules/dsh-roost/src/host.js',
  }),
  Object.freeze({
    role: 'config',
    source: 'upstream/dsh-roost/src/config.js',
    asar: 'dsh/node_modules/dsh-roost/src/config.js',
  }),
  Object.freeze({
    role: 'turn',
    source: 'upstream/dsh-roost/src/turn.js',
    asar: 'dsh/node_modules/dsh-roost/src/turn.js',
  }),
  Object.freeze({
    role: 'model-compat',
    source: 'upstream/dsh-roost/src/model-pick.js',
    asar: 'dsh/node_modules/dsh-roost/src/model-pick.js',
  }),
  Object.freeze({
    role: 'model-compat-core',
    source: 'upstream/deepseek-harness/packages/core/agent/src/runtime-types.ts',
    asar: 'dsh/node_modules/@deepseek-ai/dsh-agent/src/runtime-types.ts',
  }),
  Object.freeze({
    role: 'sidebar-nav-source',
    source: 'upstream/deepseek-harness/packages/client/ui-sidebar/src/client/roost-product-nav.tsx',
    asar: 'dsh/node_modules/@deepseek-ai/dsh-client-ui-sidebar/src/client/roost-product-nav.tsx',
  }),
  Object.freeze({
    role: 'sidebar-nav-bundle',
    source: 'upstream/deepseek-harness/packages/client/ui-sidebar/lib/client.js',
    asar: 'dsh/node_modules/@deepseek-ai/dsh-client-ui-sidebar/lib/client.js',
  }),
  Object.freeze({
    role: 'desktop-shell-bundle',
    source: 'upstream/deepseek-harness/apps/desktop/lib/main.js',
    asar: 'lib/main.js',
  }),
  Object.freeze({
    role: 'agent-loop-source',
    source: 'upstream/deepseek-harness/packages/core/agent-loop/src/agent.ts',
    asar: 'dsh/node_modules/@deepseek-ai/dsh-agent-loop/src/agent.ts',
  }),
  Object.freeze({
    role: 'agent-loop-bundle',
    source: 'upstream/deepseek-harness/packages/core/agent-loop/lib/index.js',
    asar: 'dsh/node_modules/@deepseek-ai/dsh-agent-loop/lib/index.js',
  }),
])

const REQUIRED_PHASE2_DESKTOP_MODULES = ['desktop-onboarding.js', 'desktop-model-test.js', 'desktop-first-reply.js', 'desktop-resume.js',
  'desktop-maintenance.js', 'desktop-handoff.js', 'memory-link.js', 'memory-link-data.js', 'linked-persona.js', 'linked-settings.js']
const PHASE2_SOURCE_COVERAGE_VERSION = 2

export function normalizeAsarPath(path) {
  return String(path)
    .replaceAll('\\', '/')
    .replace(/^\/+/u, '')
    .replace(/\/+$/u, '')
}

export function asarExtractionPath(path) {
  return normalizeAsarPath(path).split('/').join(sep)
}

export function packagedSourceFiles(projectRoot) {
  const sourceDirectory = join(projectRoot, 'upstream/dsh-roost/src')
  const missingRequired = REQUIRED_PHASE2_DESKTOP_MODULES.filter(
    name => !existsSync(join(sourceDirectory, name)),
  )
  if (missingRequired.length !== 0) {
    throw new Error(
      `required Phase 2 desktop source modules are missing: ${missingRequired.join(', ')}`,
    )
  }
  const desktopModules = readdirSync(sourceDirectory)
    .filter(name => /^desktop-.+\.js$/u.test(name) || REQUIRED_PHASE2_DESKTOP_MODULES.includes(name))
    .sort()
  const moduleMappings = desktopModules.map(name => Object.freeze({
    role: name.startsWith('desktop-') ? `desktop-module:${name}` : `linked-module:${name}`,
    source: `upstream/dsh-roost/src/${name}`,
    asar: `dsh/node_modules/dsh-roost/src/${name}`,
  }))
  const clientSourceDirectory = join(projectRoot, 'upstream/dsh-roost/client/src')
  if (!existsSync(clientSourceDirectory)) {
    throw new Error('required Phase 2 client source directory is missing')
  }
  const clientSourceFiles = []
  const collectClientSources = (directory, prefix = '') => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relativePath = prefix === '' ? entry.name : `${prefix}/${entry.name}`
      const fullPath = join(directory, entry.name)
      if (entry.isDirectory()) {
        collectClientSources(fullPath, relativePath)
      } else if (entry.isFile() && /\.(?:c|m)?js$/u.test(entry.name)) {
        clientSourceFiles.push(relativePath)
      }
    }
  }
  collectClientSources(clientSourceDirectory)
  const clientSourceMappings = clientSourceFiles.sort().map(relativePath =>
    Object.freeze({
      role: `client-source:${relativePath}`,
      source: `upstream/dsh-roost/client/src/${relativePath}`,
      asar: `dsh/node_modules/dsh-roost/client/src/${relativePath}`,
    })
  )
  const baseSources = PACKAGED_SOURCE_FILES.filter(
    file => !moduleMappings.some(mapping => mapping.source === file.source),
  )
  const hostIndex = baseSources.findIndex(file => file.role === 'host')
  return [
    ...baseSources.slice(0, hostIndex + 1),
    ...moduleMappings,
    ...clientSourceMappings,
    ...baseSources.slice(hostIndex + 1),
  ]
}

export function phase2SourceCoverage(projectRoot) {
  const files = packagedSourceFiles(projectRoot)
  return {
    version: PHASE2_SOURCE_COVERAGE_VERSION,
    packagedSourceCount: files.length,
    clientSourceFileCount: files.filter(
      file => file.role.startsWith('client-source:'),
    ).length,
    includesContentPanels: files.some(
      file => file.source
        === 'upstream/dsh-roost/client/src/product/content-panels.js',
    ),
  }
}

export function sha256Buffer(contents) {
  return createHash('sha256').update(contents).digest('hex')
}

export function sha256File(path) {
  return sha256Buffer(readFileSync(path))
}

export function evaluateFrozenPhase1(projectRoot) {
  return DESKTOP_RUNTIME_FILES.map(file => {
    let actualSha256
    let error
    try {
      actualSha256 = sha256File(join(projectRoot, file.source))
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught)
    }
    return {
      source: file.source,
      expectedSha256: file.expectedSha256,
      actualSha256: actualSha256 ?? null,
      matches: error === undefined && actualSha256 === file.expectedSha256,
      error: error ?? null,
    }
  })
}

export function assertCandidateMetadata(metadata, expectedRelease = PHASE2_PRODUCT_RELEASE) {
  if (metadata?.productRelease !== expectedRelease) {
    throw new Error(
      `packaged roostDesktop.productRelease must be ${expectedRelease}`,
    )
  }
  if (metadata?.updateMode !== 'manual') {
    throw new Error('packaged roostDesktop.updateMode must be manual')
  }
  return {
    productRelease: metadata.productRelease,
    updateMode: metadata.updateMode,
    candidateVersionMatches: true,
  }
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, stableValue(value[key])]),
    )
  }
  return value
}

export function assertComponentsUnchanged(current, baseline) {
  const currentJson = JSON.stringify(stableValue(current))
  const baselineJson = JSON.stringify(stableValue(baseline))
  if (currentJson !== baselineJson) {
    throw new Error(
      'source-lock components differ from reports/phase2-baseline/source-lock.json',
    )
  }
  if (current.length !== 3) {
    throw new Error('source-lock must contain exactly three pinned components')
  }
}

export function sanitizeError(error, projectRoot) {
  const message = error instanceof Error ? error.message : String(error)
  return message
    .replaceAll(projectRoot, '<roost>')
    .replaceAll(projectRoot.replaceAll('\\', '/'), '<roost>')
    .replaceAll(/\r?\n/gu, ' ')
    .slice(0, 1000)
}
