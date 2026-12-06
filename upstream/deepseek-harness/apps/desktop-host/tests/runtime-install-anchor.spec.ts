import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRuntimeResolution } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished } from 'vitest'
import { resolveDesktopInstallAnchor } from '../src/runtime-install-anchor.ts'

async function writeJson(path: string, value: object): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(value))
}

it.each([
  ['Roost managed', { ROOST_DESKTOP_MANAGED: '1' }, 'package.json'],
  ['default', {}, join('node_modules', '@deepseek-ai', 'dsh', 'package.json')],
] as const)('%s builds select the expected install anchor', (_name, environment, relativeAnchor) => {
  const runtimeDir = join(tmpdir(), 'desktop-runtime-anchor')
  expect(resolveDesktopInstallAnchor(runtimeDir, environment))
    .toBe(join(runtimeDir, relativeAnchor))
})

it('the runtime-root anchor resolves dsh-roost that the CLI dependency closure omits', async () => {
  const runtimeDir = await mkdtemp(join(tmpdir(), 'desktop-runtime-resolution-'))
  onTestFinished(async () => { await rm(runtimeDir, { recursive: true, force: true }) })
  const cliDir = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh')
  const roostDir = join(runtimeDir, 'node_modules', 'dsh-roost')
  await Promise.all([
    writeJson(join(runtimeDir, 'package.json'), {
      name: '@deepseek-ai/dsh-desktop-runtime',
      version: '0.2.3-alpha.3',
      dependencies: {
        '@deepseek-ai/dsh': '0.2.3-alpha.3',
        'dsh-roost': '1.4.12',
      },
    }),
    writeJson(join(cliDir, 'package.json'), {
      name: '@deepseek-ai/dsh',
      version: '0.2.3-alpha.3',
      dependencies: {},
    }),
    writeJson(join(roostDir, 'package.json'), {
      name: 'dsh-roost',
      version: '1.4.12',
    }),
  ])

  const cliResolution = await createRuntimeResolution({
    installAnchor: resolveDesktopInstallAnchor(runtimeDir, {}),
    home: runtimeDir,
  })
  const runtimeResolution = await createRuntimeResolution({
    installAnchor: resolveDesktopInstallAnchor(runtimeDir, { ROOST_DESKTOP_MANAGED: '1' }),
    home: runtimeDir,
  })

  expect(cliResolution.entries.some(entry => entry.name === 'dsh-roost')).toBe(false)
  expect(runtimeResolution.entries.find(entry => entry.name === 'dsh-roost')).toMatchObject({
    packageDir: roostDir,
    scope: 'installation',
    version: '1.4.12',
  })
  expect(runtimeResolution.entries.find(entry => entry.name === '@deepseek-ai/dsh')).toMatchObject({
    packageDir: cliDir,
    scope: 'installation',
    version: '0.2.3-alpha.3',
  })
})
