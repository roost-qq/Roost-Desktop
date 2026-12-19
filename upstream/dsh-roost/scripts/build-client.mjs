import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const entryPoint = resolve(root, 'client/src/entry.js')
const outfile = resolve(root, 'client/client.js')
const checkOnly = process.argv.includes('--check')

async function validateModuleContract(source) {
  let registration
  const React = new Proxy({
    Fragment: {},
    Component: class Component {},
    createElement: () => null,
    useCallback: (callback) => callback,
    useEffect: () => {},
    useMemo: (factory) => factory(),
    useRef: (value) => ({ current: value }),
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
  }, {
    get(target, property) {
      if (Object.hasOwn(target, property)) return target[property]
      return () => null
    },
  })
  const window = {
    __ModuleLoader__: {
      load(value) {
        registration = value
      },
    },
    addEventListener() {},
    matchMedia() {
      return {
        matches: false,
        addEventListener() {},
        removeEventListener() {},
      }
    },
    open() {},
    removeEventListener() {},
  }
  const context = vm.createContext({
    AbortController,
    Blob,
    URL,
    URLSearchParams,
    clearTimeout,
    console,
    fetch: globalThis.fetch,
    globalThis: undefined,
    performance,
    setTimeout,
    structuredClone,
    window,
  })
  context.globalThis = context
  vm.runInContext(source, context, { filename: 'client/client.js' })

  if (!registration || registration.id !== 'dsh-roost' || typeof registration.factory !== 'function') {
    throw new Error('client output does not register the dsh-roost module-loader factory')
  }

  const required = []
  const module = registration.factory((name) => {
    required.push(name)
    if (name === 'react') return React
    throw new Error(`unexpected external dependency in dsh-roost client: ${name}`)
  })
  if (!required.includes('react')) throw new Error('client output does not require external react')
  if (typeof module?.apply !== 'function') throw new Error('client output lost the legacy apply export')

  const contract = JSON.parse(await readFile(resolve(root, 'client/legacy-contract.json'), 'utf8'))
  const missing = contract.exports.filter((name) => !(name in module))
  if (missing.length > 0) {
    throw new Error(`client output lost legacy exports: ${missing.join(', ')}`)
  }
}

async function loadEsbuild() {
  try {
    return await import('esbuild')
  } catch {
    const pnpmStore = resolve(root, '../deepseek-harness/node_modules/.pnpm')
    const versions = (await readdir(pnpmStore))
      .filter((name) => /^esbuild@\d/.test(name))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    for (const version of versions) {
      const modulePath = resolve(pnpmStore, version, 'node_modules/esbuild/lib/main.js')
      try {
        return await import(pathToFileURL(modulePath).href)
      } catch {}
    }
    throw new Error('esbuild is unavailable; install dsh-roost devDependencies before building')
  }
}

const { build } = await loadEsbuild()
await mkdir(dirname(outfile), { recursive: true })

const result = await build({
  absWorkingDir: root,
  entryPoints: [entryPoint],
  outfile,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  external: ['react', 'react/jsx-runtime'],
  plugins: [{
    name: 'roost-local-qr',
    setup(bundle) {
      // The locked framework already contains the MIT QR generator in UMD format.
      bundle.onLoad({ filter: /[\\/]web[\\/]vendor[\\/]qrcode\.js$/ }, async ({ path }) => {
        const source = await readFile(path, 'utf8')
        const footer = source.lastIndexOf('(function (factory)')
        if (footer < 0) throw new Error('Expected the locked QR generator UMD footer')
        return { contents: source.slice(0, footer) + '\nexport default qrcode;\n', loader: 'js' }
      })
    },
  }],
  sourcemap: true,
  sourcesContent: true,
  legalComments: 'none',
  logLevel: 'info',
  metafile: true,
  write: !checkOnly,
})

const outputs = result.metafile.outputs
for (const [path, output] of Object.entries(outputs)) {
  if (!path.endsWith('client.js')) continue
  const bundledReact = Object.keys(output.inputs || {}).some((input) => (
    input.startsWith('node_modules/react/')
    || input.startsWith('node_modules/react-dom/')
  ))
  if (bundledReact) throw new Error('React must remain external')
}

if (checkOnly) {
  const generated = result.outputFiles?.find((file) => file.path === outfile)
  if (!generated) throw new Error('esbuild did not return client.js in check mode')
  let current = ''
  try {
    current = await readFile(outfile, 'utf8')
  } catch {
    current = ''
  }
  if (current !== generated.text) {
    throw new Error('client/client.js is stale; run npm run client:build')
  }
}

if (!checkOnly) {
  const source = await readFile(outfile, 'utf8')
  await validateModuleContract(source)
  await writeFile(resolve(root, 'client/client.meta.json'), JSON.stringify({
    format: 'cjs',
    entry: 'client/src/entry.js',
    external: ['react', 'react/jsx-runtime'],
  }, null, 2) + '\n')
} else {
  const generated = result.outputFiles?.find((file) => file.path === outfile)
  if (!generated) throw new Error('esbuild did not return client.js in check mode')
  await validateModuleContract(generated.text)
}
