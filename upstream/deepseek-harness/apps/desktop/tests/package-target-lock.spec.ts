import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DesktopPackageTargetBusyError,
  withDesktopPackageTargetLock,
} from '../scripts/package-target-lock.ts'

const directories: string[] = []

async function withLockDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-package-target-lock-'))
  directories.push(directory)
  await run(directory)
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

describe('desktop package target lock', () => {
  it('records the owner token and PID for the first target owner', async () => {
    await withLockDirectory(async (directory) => {
      let observed = false
      await withDesktopPackageTargetLock('win-x64', async () => {
        const record = JSON.parse(await readFile(join(directory, 'win-x64.lock'), 'utf8')) as {
          ownerToken: string
          pid: number
        }
        expect(record.ownerToken).toMatch(/^[0-9a-f-]{36}$/u)
        expect(record.pid).toBe(process.pid)
        observed = true
      }, { directory })
      expect(observed).toBe(true)
      expect(existsSync(join(directory, 'win-x64.lock'))).toBe(false)
    })
  })

  it('rejects a second owner as busy without running or replacing its work', async () => {
    await withLockDirectory(async (directory) => {
      let releaseOwner!: () => void
      let reportOwnerReady!: () => void
      const ownerReady = new Promise<void>((resolveReady) => { reportOwnerReady = resolveReady })
      const holdOwner = new Promise<void>((resolveOwner) => { releaseOwner = resolveOwner })
      const owner = withDesktopPackageTargetLock('win-x64', async () => {
        reportOwnerReady()
        await holdOwner
      }, { directory })
      await ownerReady
      const original = await readFile(join(directory, 'win-x64.lock'), 'utf8')
      let secondRan = false
      await expect(withDesktopPackageTargetLock('win-x64', async () => {
        secondRan = true
      }, { directory })).rejects.toBeInstanceOf(DesktopPackageTargetBusyError)
      expect(secondRan).toBe(false)
      expect(await readFile(join(directory, 'win-x64.lock'), 'utf8')).toBe(original)
      releaseOwner()
      await owner
    })
  })

  it('releases its own lock when packaging throws', async () => {
    await withLockDirectory(async (directory) => {
      await expect(withDesktopPackageTargetLock('win-x64', async () => {
        throw new Error('original package failure')
      }, { directory })).rejects.toThrow('original package failure')
      await expect(withDesktopPackageTargetLock('win-x64', async () => undefined, { directory })).resolves.toBeUndefined()
    })
  })
})
