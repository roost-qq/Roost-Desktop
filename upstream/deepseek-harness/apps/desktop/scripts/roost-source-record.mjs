/** Read source origin for a Roost integration extracted from an official source archive. */

import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { unzipSync } from 'fflate'

const SOURCE_LOCK_PATH = ['product', 'source-lock.json']
const SOURCE_COMPONENT = 'deepseek-harness'
const SOURCE_REPOSITORY = 'https://github.com/deepseek-ai/deepseek-harness'

function errorDetails(error) {
  return error instanceof Error ? error.message : String(error)
}

function record(value, label) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`roost source record: ${label} must be an object`)
  }
  return value
}

function stringField(value, name, label) {
  const entry = value[name]
  if (typeof entry !== 'string' || entry === '') {
    throw new Error(`roost source record: ${label}.${name} must be a non-empty string`)
  }
  return entry
}

function canonicalDirectory(path, label) {
  try {
    return realpathSync(path)
  } catch (error) {
    throw new Error(`roost source record: cannot resolve ${label} ${path}: ${errorDetails(error)}`)
  }
}

function containedPath(root, path, label) {
  if (isAbsolute(path)) {
    throw new Error(`roost source record: ${label} must be relative to the integration root`)
  }
  let canonical
  try {
    canonical = realpathSync(resolve(root, path))
  } catch (error) {
    throw new Error(`roost source record: cannot resolve ${label} ${path}: ${errorDetails(error)}`)
  }
  const fromRoot = relative(root, canonical)
  if (fromRoot === '' || fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error(`roost source record: ${label} must stay inside the integration root`)
  }
  return canonical
}

function packageVersion(repositoryRoot) {
  const path = join(repositoryRoot, 'package.json')
  let parsed
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`roost source record: cannot read ${path}: ${errorDetails(error)}`)
  }
  return stringField(record(parsed, 'repository package.json'), 'version', 'repository package.json')
}

function archiveRoot(archivePath, expectedRoot) {
  const bytes = readFileSync(archivePath)
  const roots = new Set()
  try {
    unzipSync(bytes, {
      filter(file) {
        const path = file.name.replaceAll('\\', '/')
        if (path !== '' && path !== '/') roots.add(path.split('/')[0])
        return false
      },
    })
  } catch (error) {
    throw new Error(`roost source record: cannot inspect archive ${archivePath}: ${errorDetails(error)}`)
  }
  if (roots.size !== 1) {
    throw new Error(`roost source record: archive must contain one root directory; found ${[...roots].join(', ') || 'none'}`)
  }
  const actualRoot = [...roots][0]
  if (actualRoot !== expectedRoot) {
    throw new Error(`roost source record: archive root ${JSON.stringify(actualRoot)} does not match ${JSON.stringify(expectedRoot)}`)
  }
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') }
}

/**
 * Read and verify the official deepseek-harness archive described by an integration's source lock.
 * @param {{integrationRoot: string, repositoryRoot: string}} options Integration and extracted repository roots.
 * @returns Locked product version, baseline commit, local-patch state, and archive source record.
 */
export function readRoostSourceRecord(options) {
  const parsedOptions = record(options, 'options')
  const integrationRoot = canonicalDirectory(
    stringField(parsedOptions, 'integrationRoot', 'options'),
    'integration root',
  )
  const actualRepositoryRoot = canonicalDirectory(
    stringField(parsedOptions, 'repositoryRoot', 'options'),
    'repository root',
  )
  const sourceLockPath = join(integrationRoot, ...SOURCE_LOCK_PATH)
  let lockValue
  try {
    lockValue = JSON.parse(readFileSync(sourceLockPath, 'utf8'))
  } catch (error) {
    throw new Error(`roost source record: cannot read ${sourceLockPath}: ${errorDetails(error)}`)
  }
  const lock = record(lockValue, 'source lock')
  if (lock.schemaVersion !== 1) {
    throw new Error(`roost source record: source-lock schemaVersion must be 1`)
  }
  if (!Array.isArray(lock.components)) {
    throw new Error('roost source record: source-lock components must be an array')
  }
  const components = lock.components.map((value, index) => record(value, `components[${index}]`))
  const matches = components.filter(component => stringField(component, 'id', 'component') === SOURCE_COMPONENT)
  if (matches.length !== 1) {
    throw new Error(`roost source record: source lock must contain exactly one ${SOURCE_COMPONENT} component`)
  }

  const component = matches[0]
  if (component.repository !== SOURCE_REPOSITORY) {
    throw new Error(`roost source record: ${SOURCE_COMPONENT} repository must be ${SOURCE_REPOSITORY}`)
  }
  const version = stringField(component, 'version', SOURCE_COMPONENT)
  const repositoryVersion = packageVersion(actualRepositoryRoot)
  if (version !== repositoryVersion) {
    throw new Error(`roost source record: locked version ${version} does not match repository version ${repositoryVersion}`)
  }
  const commit = stringField(component, 'commit', SOURCE_COMPONENT).toLowerCase()
  if (!/^[0-9a-f]{40}$/u.test(commit)) {
    throw new Error('roost source record: source-lock commit must be a 40-character hexadecimal hash')
  }

  const source = record(component.source, `${SOURCE_COMPONENT}.source`)
  if (source.kind !== 'github-commit-archive') {
    throw new Error('roost source record: source kind must be github-commit-archive')
  }
  const archive = stringField(source, 'archive', `${SOURCE_COMPONENT}.source`)
  const directory = stringField(source, 'directory', `${SOURCE_COMPONENT}.source`)
  const declaredArchiveRoot = stringField(source, 'archiveRoot', `${SOURCE_COMPONENT}.source`)
  const expectedArchiveRoot = `${SOURCE_COMPONENT}-${commit}`
  if (declaredArchiveRoot !== expectedArchiveRoot) {
    throw new Error(`roost source record: archiveRoot ${declaredArchiveRoot} does not match commit ${commit}`)
  }
  const lockedSha256 = stringField(source, 'sha256', `${SOURCE_COMPONENT}.source`).toLowerCase()
  if (!/^[0-9a-f]{64}$/u.test(lockedSha256)) {
    throw new Error('roost source record: archive SHA-256 must be a 64-character hexadecimal digest')
  }

  const sourceDirectory = containedPath(integrationRoot, directory, 'source directory')
  if (sourceDirectory !== actualRepositoryRoot) {
    throw new Error(`roost source record: source directory ${sourceDirectory} does not match repository root ${actualRepositoryRoot}`)
  }
  const archivePath = containedPath(integrationRoot, archive, 'archive')
  const inspected = archiveRoot(archivePath, declaredArchiveRoot)
  if (lockedSha256 !== inspected.sha256) {
    throw new Error(`roost source record: archive SHA-256 ${inspected.sha256} does not match locked ${lockedSha256}`)
  }

  return {
    version,
    commit,
    dirty: true,
    source: {
      kind: 'archive',
      archive: archive.replaceAll('\\', '/'),
      archiveRoot: declaredArchiveRoot,
      sha256: inspected.sha256,
      extractedSourceIntegrity: 'not-verified',
      git: null,
    },
  }
}
