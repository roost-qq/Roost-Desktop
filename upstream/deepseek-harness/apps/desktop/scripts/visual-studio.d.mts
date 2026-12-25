/** Locate the x86/x64 compiler, querying prerelease installations only if necessary. */
export function findVisualStudio(query: (args: string[]) => Promise<string>): Promise<string>
/** Locate a target compiler while preparing the synchronous native build environment. */
export function findVisualStudioSync(component: string, query: (args: string[]) => string): string
