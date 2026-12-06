/** Packaged smoke paths follow the explicitly selected Desktop product. */

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { packagedRuntimePaths } from '../scripts/packaged-runtime-paths.ts'

const artifacts = 'C:\\artifacts'

describe('packaged runtime paths', () => {
  it('uses the Roost Desktop executable and directories for an explicit Roost build', () => {
    expect(packagedRuntimePaths(artifacts, 'win-x64', { DSH_DESKTOP_PRODUCT: 'roost' })).toEqual({
      application: join(artifacts, 'win-unpacked'),
      resources: join(artifacts, 'win-unpacked', 'resources'),
      executable: join(artifacts, 'win-unpacked', 'Roost Desktop.exe'),
    })
  })

  it.each([
    ['win-x64', join(artifacts, 'win-unpacked'), join(artifacts, 'win-unpacked', 'DeepSeek Harness.exe')],
    ['mac-arm64', join(artifacts, 'mac-arm64', 'DeepSeek Harness.app', 'Contents'),
      join(artifacts, 'mac-arm64', 'DeepSeek Harness.app', 'Contents', 'MacOS', 'DeepSeek Harness')],
    ['mac-x64', join(artifacts, 'mac', 'DeepSeek Harness.app', 'Contents'),
      join(artifacts, 'mac', 'DeepSeek Harness.app', 'Contents', 'MacOS', 'DeepSeek Harness')],
  ] as const)('preserves the default DeepSeek paths for %s', (target, application, executable) => {
    expect(packagedRuntimePaths(artifacts, target, {})).toMatchObject({ application, executable })
  })

  it('rejects a non-Roost product marker', () => {
    expect(() => packagedRuntimePaths(artifacts, 'win-x64', { DSH_DESKTOP_PRODUCT: 'other' }))
      .toThrow('DSH_DESKTOP_PRODUCT must be roost')
  })
})
