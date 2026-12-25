/** Keep the stable toolchain when a newer Insiders installation is also present. */
function queries(component) {
  const stable = ['-latest', '-products', '*', '-requires', component, '-property', 'installationPath']
  return [stable, [...stable, '-prerelease']]
}

/**
 * @param {(args: string[]) => Promise<string>} query Run vswhere, rejecting on process errors.
 * @returns {Promise<string>} The first matching x86/x64 installation, or an empty string.
 */
export async function findVisualStudio(query) {
  for (const args of queries('Microsoft.VisualStudio.Component.VC.Tools.x86.x64')) {
    const path = (await query(args)).trim()
    if (path) return path
  }
  return ''
}

/**
 * @param {string} component Required target compiler.
 * @param {(args: string[]) => string} query Run vswhere, throwing on process errors.
 * @returns {string} The first matching installation, or an empty string.
 */
export function findVisualStudioSync(component, query) {
  for (const args of queries(component)) {
    const path = query(args).trim()
    if (path) return path
  }
  return ''
}
