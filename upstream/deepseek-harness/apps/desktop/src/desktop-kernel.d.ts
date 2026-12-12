/** The shell bundles the same update verifier as the managed Host at build time. */
import type { materializeRoostSeed } from './roost-seed.ts'

export interface KernelBoot {
  readonly root?: string
  readonly confirm?: (url: string, cookie: string) => Promise<void>
}

export declare function resolveKernelProxies(resolveProxy: (url: string) => Promise<string>): Promise<string>

export declare function prepareDesktopKernel(
  home: string, seed: string, materialize: typeof materializeRoostSeed,
  request: typeof globalThis.fetch, protection: typeof import('electron').safeStorage,
): Promise<KernelBoot>
