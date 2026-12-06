import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = resolve(moduleDirectory, '..');
export const PROCESS_TIMEOUT_MS = 20_000;
export const CHILD_PROCESS_TIMEOUT_MS = 10_000;
export const EXPECTED_ADDONS = [
  'frame-forwarding.node',
  'shared-texture-hop.node',
  'shared-texture-ingress.node',
];

const RESULT_BEGIN = '@@ROOST_NODE_PROBE_BEGIN@@';
const RESULT_END = '@@ROOST_NODE_PROBE_END@@';
const MAX_PROCESS_OUTPUT_BYTES = 2 * 1024 * 1024;
const SAFE_ENVIRONMENT_KEYS = [
  'PATH',
  'PATHEXT',
  'SystemRoot',
  'SYSTEMROOT',
  'WINDIR',
  'ComSpec',
  'SystemDrive',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'PROCESSOR_IDENTIFIER',
  'OS',
  'LANG',
  'LC_ALL',
];

const SQLITE_WRITE_STAGE = String.raw`
(async () => {
  const config = JSON.parse(process.argv[process.argv.length - 1]);
  const { execFile } = require("node:child_process");
  const { existsSync, mkdirSync } = require("node:fs");
  const { pathToFileURL } = require("node:url");
  const checks = {};
  const runtime = {
    electronVersion: process.versions.electron || null,
    nodeVersion: process.versions.node,
    arch: process.arch,
    platform: process.platform,
    execPath: process.execPath,
    runtimeKind: process.versions.electron ? "electron" : "system-node"
  };

  function failure(error) {
    return {
      name: error && error.name ? error.name : "Error",
      message: error && error.message ? String(error.message) : String(error),
      code: error && error.code !== undefined ? error.code : null
    };
  }

  function capture(id, operation) {
    return Promise.resolve()
      .then(operation)
      .then((evidence) => {
        checks[id] = { status: "passed", ...evidence };
      })
      .catch((error) => {
        checks[id] = { status: "failed", error: failure(error) };
      });
  }

  function emit() {
    const summary = {
      passed: Object.values(checks).filter((check) => check.status === "passed").length,
      failed: Object.values(checks).filter((check) => check.status === "failed").length
    };
    process.stdout.write("${RESULT_BEGIN}\n" + JSON.stringify({
      status: summary.failed === 0 ? "passed" : "failed",
      runtime,
      checks,
      summary
    }) + "\n${RESULT_END}\n");
  }

  await capture("environment", async () => {
    const expected = {
      ELECTRON_RUN_AS_NODE: "1",
      DSH_HOME: config.dshHome,
      DSH_ROOST_DATA: config.dshRoostData,
      ROOST_HOME: config.roostHome
    };
    const actual = Object.fromEntries(
      Object.keys(expected).map((key) => [key, process.env[key] || null])
    );
    if (Object.entries(expected).some(([key, value]) => actual[key] !== value)) {
      throw new Error("Probe process environment does not contain the required isolated paths.");
    }
    const execPathMatches =
      process.execPath.toLowerCase() === config.requestedElectron.toLowerCase();
    if (!execPathMatches) {
      throw new Error("Process execPath does not match the requested Electron executable.");
    }
    return {
      expectedKeys: Object.keys(expected),
      valuesMatch: true,
      execPathMatches: true
    };
  });

  await capture("fetch", async () => ({
    available: typeof fetch === "function",
    type: typeof fetch
  }));
  if (checks.fetch && !checks.fetch.available) {
    checks.fetch.status = "failed";
    checks.fetch.error = { name: "Error", message: "global fetch is unavailable", code: null };
  }

  await capture("websocket", async () => ({
    available: typeof WebSocket === "function",
    type: typeof WebSocket
  }));
  if (checks.websocket && !checks.websocket.available) {
    checks.websocket.status = "failed";
    checks.websocket.error = {
      name: "Error",
      message: "global WebSocket is unavailable",
      code: null
    };
  }

  await capture("esmImport", async () => {
    const imported = await import(
      pathToFileURL(config.esmPath).href + "?nonce=" + encodeURIComponent(config.nonce)
    );
    if (imported.marker !== config.nonce) {
      throw new Error("Imported ESM marker did not match the probe value.");
    }
    return {
      markerMatched: true,
      sourcePath: config.esmPath,
      exportNames: Object.keys(imported).sort()
    };
  });

  await capture("childProcess", async () => {
    const result = await new Promise((resolvePromise) => {
      execFile(
        process.execPath,
        [config.childScriptPath, config.childMarker, config.esmPath],
        {
          cwd: config.runDirectory,
          env: process.env,
          encoding: "utf8",
          maxBuffer: 256 * 1024,
          shell: false,
          timeout: ${CHILD_PROCESS_TIMEOUT_MS},
          windowsHide: true
        },
        (error, stdout, stderr) => {
          resolvePromise({
            error,
            stdout: String(stdout || "").trim(),
            stderr: String(stderr || "").trim()
          });
        }
      );
    });
    if (result.error) {
      throw new Error(
        "Node-mode child failed: " + result.error.message +
        (result.stderr ? " | stderr: " + result.stderr.slice(0, 1000) : "")
      );
    }
    let payload;
    try {
      payload = JSON.parse(result.stdout.split(/\r?\n/).filter(Boolean).at(-1));
    } catch (error) {
      throw new Error("Node-mode child returned invalid JSON: " + error.message);
    }
    if (payload.marker !== config.childMarker) {
      throw new Error("Node-mode child marker did not match.");
    }
    if (payload.runtime.execPath.toLowerCase() !== process.execPath.toLowerCase()) {
      throw new Error("Node-mode child did not run through process.execPath.");
    }
    if (
      !payload.chinesePathExists ||
      payload.chineseArgument !== config.childMarker ||
      payload.electronRunAsNode !== "1"
    ) {
      throw new Error("Node-mode child did not preserve Chinese path and argument values.");
    }
    return {
      launchedWithProcessExecPath: true,
      child: payload
    };
  });

  await capture("sqliteWrite", async () => {
    mkdirSync(config.databaseDirectory, { recursive: true });
    const { DatabaseSync } = await import("node:sqlite");
    const database = new DatabaseSync(config.databasePath);
    try {
      database.exec(
        "CREATE TABLE IF NOT EXISTS probe_values (" +
        "id TEXT PRIMARY KEY, value TEXT NOT NULL, created_at TEXT NOT NULL)"
      );
      database
        .prepare("INSERT INTO probe_values (id, value, created_at) VALUES (?, ?, ?)")
        .run("persistence", config.uniqueValue, new Date().toISOString());
    } finally {
      database.close();
    }
    return {
      databasePath: config.databasePath,
      uniqueValue: config.uniqueValue,
      closed: true
    };
  });

  emit();
})().catch((error) => {
  process.stdout.write("${RESULT_BEGIN}\n" + JSON.stringify({
    status: "failed",
    runtime: {
      electronVersion: process.versions.electron || null,
      nodeVersion: process.versions.node,
      arch: process.arch,
      platform: process.platform,
      execPath: process.execPath,
      runtimeKind: process.versions.electron ? "electron" : "system-node"
    },
    checks: {},
    summary: { passed: 0, failed: 1 },
    error: {
      name: error && error.name ? error.name : "Error",
      message: error && error.message ? String(error.message) : String(error),
      code: error && error.code !== undefined ? error.code : null
    }
  }) + "\n${RESULT_END}\n");
});
`;

const SQLITE_READ_STAGE = String.raw`
(async () => {
  const config = JSON.parse(process.argv[process.argv.length - 1]);
  const { existsSync } = require("node:fs");
  const runtime = {
    electronVersion: process.versions.electron || null,
    nodeVersion: process.versions.node,
    arch: process.arch,
    platform: process.platform,
    execPath: process.execPath,
    runtimeKind: process.versions.electron ? "electron" : "system-node"
  };
  try {
    if (!existsSync(config.databasePath)) {
      throw new Error("SQLite database is missing in the second process.");
    }
    const { DatabaseSync } = await import("node:sqlite");
    const database = new DatabaseSync(config.databasePath);
    let row;
    try {
      row = database
        .prepare("SELECT value FROM probe_values WHERE id = ?")
        .get("persistence");
    } finally {
      database.close();
    }
    const value = row && row.value ? String(row.value) : null;
    const matched = value === config.uniqueValue;
    process.stdout.write("${RESULT_BEGIN}\n" + JSON.stringify({
      status: matched ? "passed" : "failed",
      runtime,
      checks: {
        sqliteRead: matched
          ? {
              status: "passed",
              databasePath: config.databasePath,
              value,
              matched: true
            }
          : {
              status: "failed",
              databasePath: config.databasePath,
              value,
              matched: false,
              error: {
                name: "Error",
                message: "Persisted SQLite value did not match the first process",
                code: null
              }
            }
      },
      summary: { passed: matched ? 1 : 0, failed: matched ? 0 : 1 }
    }) + "\n${RESULT_END}\n");
  } catch (error) {
    process.stdout.write("${RESULT_BEGIN}\n" + JSON.stringify({
      status: "failed",
      runtime,
      checks: {
        sqliteRead: {
          status: "failed",
          error: {
            name: error && error.name ? error.name : "Error",
            message: error && error.message ? String(error.message) : String(error),
            code: error && error.code !== undefined ? error.code : null
          }
        }
      },
      summary: { passed: 0, failed: 1 }
    }) + "\n${RESULT_END}\n");
  }
})();
`;

const NATIVE_ADDON_STAGE = String.raw`
(async () => {
  const addonPath = process.argv[process.argv.length - 1];
  const runtime = {
    electronVersion: process.versions.electron || null,
    nodeVersion: process.versions.node,
    arch: process.arch,
    platform: process.platform,
    execPath: process.execPath,
    runtimeKind: process.versions.electron ? "electron" : "system-node"
  };
  try {
    const addon = require(addonPath);
    process.stdout.write("${RESULT_BEGIN}\n" + JSON.stringify({
      status: "passed",
      runtime,
      checks: {
        requireAddon: {
          status: "passed",
          addonPath,
          exportNames: Object.keys(addon || {}).sort()
        }
      },
      summary: { passed: 1, failed: 0 }
    }) + "\n${RESULT_END}\n");
  } catch (error) {
    process.stdout.write("${RESULT_BEGIN}\n" + JSON.stringify({
      status: "failed",
      runtime,
      checks: {
        requireAddon: {
          status: "failed",
          addonPath,
          error: {
            name: error && error.name ? error.name : "Error",
            message: error && error.message ? String(error.message) : String(error),
            code: error && error.code !== undefined ? error.code : null
          }
        }
      },
      summary: { passed: 0, failed: 1 }
    }) + "\n${RESULT_END}\n");
  }
})();
`;

function isWithin(parent, candidate) {
  const relative = resolve(candidate).slice(resolve(parent).length);
  return (
    resolve(candidate) === resolve(parent) ||
    relative.startsWith(sep) ||
    relative.startsWith('/')
  );
}

async function pathExists(target) {
  try {
    await access(target, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function hashFile(target) {
  const hash = createHash('sha256');
  hash.update(await readFile(target));
  return hash.digest('hex');
}

function safeError(error) {
  return {
    name: error?.name ?? 'Error',
    message: String(error?.message ?? error),
    code: error?.code ?? null,
  };
}

function safeOutput(value, limit = 2_000) {
  if (!value) {
    return '';
  }
  const text = String(value);
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

export function parseArguments(argv) {
  const parsed = {
    electron: null,
    dataRoot: null,
    out: null,
    addonDirectory: null,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help') {
      parsed.help = true;
      continue;
    }
    if (!['--electron', '--data-root', '--out', '--addon-directory'].includes(argument)) {
      throw new Error(`Unknown argument "${argument}".`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`${argument} requires a path.`);
    }
    index += 1;
    if (argument === '--electron') {
      parsed.electron = value;
    } else if (argument === '--data-root') {
      parsed.dataRoot = value;
    } else if (argument === '--out') {
      parsed.out = value;
    } else {
      parsed.addonDirectory = value;
    }
  }
  if (parsed.help) {
    return parsed;
  }
  for (const required of ['electron', 'dataRoot', 'out']) {
    if (!parsed[required]) {
      throw new Error(`--${required === 'dataRoot' ? 'data-root' : required} is required.`);
    }
  }
  if (!isAbsolute(parsed.electron)) {
    throw new Error('--electron must be an absolute path.');
  }
  parsed.electron = resolve(parsed.electron);
  parsed.dataRoot = resolve(PROJECT_ROOT, parsed.dataRoot);
  parsed.out = resolve(PROJECT_ROOT, parsed.out);
  parsed.addonDirectory = parsed.addonDirectory
    ? resolve(PROJECT_ROOT, parsed.addonDirectory)
    : null;
  if (!isWithin(PROJECT_ROOT, parsed.dataRoot)) {
    throw new Error('--data-root must be inside the Roost Desktop project.');
  }
  return parsed;
}

export function usage() {
  return [
    'Usage:',
    '  node packaging/probe-electron-node.mjs --electron <absolute-electron.exe>',
    '    --data-root <project-temporary-directory> --out <report.json>',
    '    [--addon-directory <directory-containing-.node-files>]',
    '',
    `Every probe process has a fixed ${PROCESS_TIMEOUT_MS} ms timeout.`,
  ].join('\n');
}

export function createIsolatedEnvironment(paths) {
  const environment = {};
  const sourceEntries = new Map(
    Object.entries(process.env).map(([key, value]) => [key.toLowerCase(), [key, value]]),
  );
  for (const key of SAFE_ENVIRONMENT_KEYS) {
    const entry = sourceEntries.get(key.toLowerCase());
    if (entry && entry[1] !== undefined) {
      environment[entry[0]] = entry[1];
    }
  }
  return {
    ...environment,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_HOME: paths.dshHome,
    DSH_ROOST_DATA: paths.dshRoostData,
    ROOST_HOME: paths.roostHome,
    HOME: paths.home,
    USERPROFILE: paths.home,
    XDG_CONFIG_HOME: paths.xdgConfigHome,
    XDG_CACHE_HOME: paths.xdgCacheHome,
    TEMP: paths.temporaryDirectory,
    TMP: paths.temporaryDirectory,
    TZ: 'UTC',
  };
}

function parseEnvelope(stdout) {
  const begin = stdout.lastIndexOf(RESULT_BEGIN);
  const end = stdout.indexOf(RESULT_END, begin + RESULT_BEGIN.length);
  if (begin === -1 || end === -1) {
    return null;
  }
  const text = stdout.slice(begin + RESULT_BEGIN.length, end).trim();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function runProcess(executable, args, options) {
  return new Promise((resolvePromise) => {
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let outputLimitExceeded = false;
    let timedOut = false;
    let settled = false;
    const startedAt = new Date().toISOString();
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs);
    timeout.unref?.();

    const collect = (chunk, stream) => {
      const text = String(chunk);
      if (stream === 'stdout') {
        stdoutBytes += Buffer.byteLength(text);
        if (stdoutBytes <= MAX_PROCESS_OUTPUT_BYTES) {
          stdout += text;
        } else {
          outputLimitExceeded = true;
          child.kill();
        }
      } else {
        stderrBytes += Buffer.byteLength(text);
        if (stderrBytes <= MAX_PROCESS_OUTPUT_BYTES) {
          stderr += text;
        } else {
          outputLimitExceeded = true;
          child.kill();
        }
      }
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => collect(chunk, 'stdout'));
    child.stderr.on('data', (chunk) => collect(chunk, 'stderr'));

    const finish = (error, exitCode, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      const endedAt = new Date().toISOString();
      const payload = parseEnvelope(stdout);
      resolvePromise({
        status:
          !error &&
          !timedOut &&
          !outputLimitExceeded &&
          exitCode === 0 &&
          payload !== null
            ? 'passed'
            : 'failed',
        request: {
          executable,
          argumentCount: args.length,
          argumentSummary: args
            .slice(0, 4)
            .map((argument, index) => (index === 1 ? '<fixed-probe-script>' : argument)),
        },
        process: {
          pid: child.pid ?? null,
          exitCode,
          signal: signal ?? null,
          timedOut,
          outputLimitExceeded,
          startedAt,
          endedAt,
        },
        payload,
        stdout: safeOutput(stdout),
        stderr: safeOutput(stderr),
        error: error
          ? safeError(error)
          : timedOut
            ? { name: 'TimeoutError', message: `Process exceeded ${options.timeoutMs} ms.`, code: null }
            : payload === null
              ? { name: 'ProtocolError', message: 'Probe result envelope was missing.', code: null }
              : null,
      });
    };

    child.on('error', (error) => finish(error, null, null));
    child.on('close', (exitCode, signal) => finish(null, exitCode, signal));
  });
}

function workerRuntime(first) {
  return first.payload?.runtime ?? {
    electronVersion: null,
    nodeVersion: null,
    arch: null,
    platform: null,
    execPath: null,
    runtimeKind: 'unknown',
  };
}

function evidenceRuntime(first, requestedElectron) {
  const runtime = workerRuntime(first);
  const expectedPath = requestedElectron.toLowerCase();
  const actualPath = runtime.execPath?.toLowerCase() ?? null;
  return {
    ...runtime,
    evidenceKind:
      runtime.runtimeKind === 'electron' ? 'real-electron' : 'system-node-substitute',
    requestedElectronPath: requestedElectron,
    requestedPathMatches: actualPath === expectedPath,
  };
}

function aggregateCheckStatus(statuses) {
  if (statuses.some((status) => status === 'failed')) {
    return 'failed';
  }
  if (statuses.some((status) => status === 'not-verified')) {
    return 'not-verified';
  }
  return 'passed';
}

function summarize(checks) {
  const summary = { passed: 0, failed: 0, notVerified: 0 };
  for (const check of Object.values(checks)) {
    if (check.status === 'passed') {
      summary.passed += 1;
    } else if (check.status === 'failed') {
      summary.failed += 1;
    } else {
      summary.notVerified += 1;
    }
  }
  return summary;
}

async function inspectAddonDirectory(addonDirectory, execution) {
  if (!addonDirectory) {
    return {
      status: 'not-verified',
      directory: null,
      records: [],
      reason: '--addon-directory was not supplied.',
    };
  }
  let directoryPresent;
  try {
    directoryPresent = (await stat(addonDirectory)).isDirectory();
  } catch {
    directoryPresent = false;
  }
  if (!directoryPresent) {
    return {
      status: 'failed',
      directory: addonDirectory,
      records: EXPECTED_ADDONS.map((name) => ({
        name,
        path: join(addonDirectory, name),
        status: 'failed',
        present: false,
        error: {
          name: 'Error',
          message: 'Addon directory is missing or is not a directory.',
          code: 'ADDON_DIRECTORY_MISSING',
        },
      })),
      reason: 'The supplied addon directory is unavailable.',
    };
  }
  const actualNames = (await readdir(addonDirectory))
    .filter((name) => name.toLowerCase().endsWith('.node'))
    .sort((left, right) => left.localeCompare(right));
  const allNames = [...new Set([...EXPECTED_ADDONS, ...actualNames])].sort();
  const records = [];
  for (const name of allNames) {
    const target = join(addonDirectory, name);
    const present = await pathExists(target);
    if (!present) {
      records.push({
        name,
        path: target,
        expected: EXPECTED_ADDONS.includes(name),
        present: false,
        status: 'failed',
        error: {
          name: 'Error',
          message: 'Expected native addon is missing.',
          code: 'ADDON_MISSING',
        },
      });
      continue;
    }
    const sha256 = await hashFile(target);
    const processResult = await runProcess(
      execution.electron,
      ['-e', NATIVE_ADDON_STAGE, target],
      {
        cwd: execution.cwd,
        env: execution.env,
        timeoutMs: PROCESS_TIMEOUT_MS,
      },
    );
    records.push({
      name,
      path: target,
      expected: EXPECTED_ADDONS.includes(name),
      present: true,
      sha256,
      status:
        processResult.status === 'passed' &&
        processResult.payload?.checks?.requireAddon?.status === 'passed'
          ? 'passed'
          : 'failed',
      process: processResult.process,
      runtime: processResult.payload?.runtime ?? null,
      evidence: processResult.payload?.checks?.requireAddon ?? null,
      stdout: processResult.stdout,
      stderr: processResult.stderr,
      error: processResult.error,
    });
  }
  const status = aggregateCheckStatus(records.map((record) => record.status));
  return {
    status,
    directory: addonDirectory,
    records,
    reason:
      status === 'passed'
        ? 'Every present expected addon loaded in its own Node-mode process.'
        : 'One or more native addon probes failed; see independent records.',
  };
}

export async function runProbe(options) {
  const requestedElectron = resolve(options.electron);
  const electronPresent = await pathExists(requestedElectron);
  const electronFile = electronPresent
    ? (await stat(requestedElectron)).isFile()
    : false;
  if (!electronPresent || !electronFile) {
    throw new Error('--electron must point to an existing file.');
  }
  const dataRoot = resolve(options.dataRoot);
  if (!isWithin(PROJECT_ROOT, dataRoot)) {
    throw new Error('--data-root must be inside the Roost Desktop project.');
  }

  const nonce = randomUUID();
  const runDirectory = join(
    dataRoot,
    `Electron Node 能力 探测 ${new Date().toISOString().replaceAll(':', '-')}-${nonce.slice(0, 8)}`,
  );
  const home = join(runDirectory, '用户 配置 HOME');
  const dshHome = join(runDirectory, 'DSH 数据');
  const dshRoostData = join(runDirectory, 'DSH Roost 数据');
  const roostHome = join(runDirectory, 'Roost 首页');
  const temporaryDirectory = join(runDirectory, '临时 目录');
  const xdgConfigHome = join(home, '.config');
  const xdgCacheHome = join(home, '.cache');
  const databaseDirectory = join(runDirectory, 'SQLite 数据库');
  const databasePath = join(databaseDirectory, '能力 探测.sqlite');
  const esmPath = join(runDirectory, 'ESM 中文 模块.mjs');
  const childScriptPath = join(runDirectory, '子进程 中文 参数.mjs');
  const childMarker = '子进程参数 中文与空格';
  const uniqueValue = `sqlite-value-${nonce}`;

  for (const target of [
    runDirectory,
    home,
    dshHome,
    dshRoostData,
    roostHome,
    temporaryDirectory,
    xdgConfigHome,
    xdgCacheHome,
    databaseDirectory,
  ]) {
    await mkdir(target, { recursive: true });
  }
  await writeFile(
    esmPath,
    `export const marker = ${JSON.stringify(nonce)};\nexport const path = import.meta.url;\n`,
    'utf8',
  );
  await writeFile(
    childScriptPath,
    [
      'import { existsSync } from "node:fs";',
      'const [marker, chinesePath] = process.argv.slice(2);',
      'process.stdout.write(JSON.stringify({',
      '  marker,',
      '  chineseArgument: marker,',
      '  chinesePath,',
      '  chinesePathExists: existsSync(chinesePath),',
      '  cwd: process.cwd(),',
      '  runtime: {',
      '    electronVersion: process.versions.electron || null,',
      '    nodeVersion: process.versions.node,',
      '    arch: process.arch,',
      '    platform: process.platform,',
      '    execPath: process.execPath,',
      '    runtimeKind: process.versions.electron ? "electron" : "system-node"',
      '  },',
      '  electronRunAsNode: process.env.ELECTRON_RUN_AS_NODE || null',
      '}) + "\\n");',
      '',
    ].join('\n'),
    'utf8',
  );

  const paths = {
    home,
    dshHome,
    dshRoostData,
    roostHome,
    temporaryDirectory,
    xdgConfigHome,
    xdgCacheHome,
  };
  const environment = createIsolatedEnvironment(paths);
  const writeConfig = {
    nonce,
    uniqueValue,
    runDirectory,
    dshHome,
    dshRoostData,
    roostHome,
    databaseDirectory,
    databasePath,
    esmPath,
    childScriptPath,
    childMarker,
    requestedElectron,
  };

  const first = await runProcess(
    requestedElectron,
    ['-e', SQLITE_WRITE_STAGE, JSON.stringify(writeConfig)],
    {
      cwd: runDirectory,
      env: environment,
      timeoutMs: PROCESS_TIMEOUT_MS,
    },
  );
  const second = await runProcess(
    requestedElectron,
    [
      '-e',
      SQLITE_READ_STAGE,
      JSON.stringify({ databasePath, uniqueValue }),
    ],
    {
      cwd: runDirectory,
      env: environment,
      timeoutMs: PROCESS_TIMEOUT_MS,
    },
  );

  const nativeAddons = await inspectAddonDirectory(options.addonDirectory ?? null, {
    electron: requestedElectron,
    cwd: runDirectory,
    env: environment,
  });

  const firstChecks = first.payload?.checks ?? {};
  const sqlitePersistenceStatus =
    firstChecks.sqliteWrite?.status === 'passed' &&
    second.payload?.checks?.sqliteRead?.status === 'passed'
      ? 'passed'
      : 'failed';
  const checks = {
    environment: firstChecks.environment ?? {
      status: 'failed',
      error: first.error ?? { name: 'ProtocolError', message: 'Environment check missing.', code: null },
    },
    fetch: firstChecks.fetch ?? {
      status: 'failed',
      error: first.error ?? { name: 'ProtocolError', message: 'fetch check missing.', code: null },
    },
    websocket: firstChecks.websocket ?? {
      status: 'failed',
      error: first.error ?? { name: 'ProtocolError', message: 'WebSocket check missing.', code: null },
    },
    esmImport: firstChecks.esmImport ?? {
      status: 'failed',
      error: first.error ?? { name: 'ProtocolError', message: 'ESM import check missing.', code: null },
    },
    childProcess: firstChecks.childProcess ?? {
      status: 'failed',
      error: first.error ?? { name: 'ProtocolError', message: 'child_process check missing.', code: null },
    },
    sqlitePersistence: {
      status: sqlitePersistenceStatus,
      firstProcess: {
        status: firstChecks.sqliteWrite?.status ?? 'failed',
        evidence: firstChecks.sqliteWrite ?? null,
      },
      secondProcess: {
        status: second.payload?.checks?.sqliteRead?.status ?? 'failed',
        evidence: second.payload?.checks?.sqliteRead ?? null,
      },
    },
    nativeAddons,
  };
  if (first.status !== 'passed' && !Object.values(checks).some((check) => check.status === 'failed')) {
    checks.firstProcess = {
      status: 'failed',
      process: first.process,
      error: first.error,
      stdout: first.stdout,
      stderr: first.stderr,
    };
  }
  if (second.status !== 'passed' && checks.sqlitePersistence.status !== 'failed') {
    checks.secondProcess = {
      status: 'failed',
      process: second.process,
      error: second.error,
      stdout: second.stdout,
      stderr: second.stderr,
    };
  }

  const runtime = evidenceRuntime(first, requestedElectron);
  const summary = summarize(checks);
  const status =
    summary.failed > 0
      ? 'failed'
      : runtime.evidenceKind !== 'real-electron' || summary.notVerified > 0
        ? 'not-verified'
        : 'passed';
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status,
    outcome:
      status === 'passed'
        ? 'success'
        : status === 'failed'
          ? 'failed'
          : 'not-verified',
    runtime,
    electron: {
      requestedPath: requestedElectron,
      present: electronPresent,
      file: electronFile,
      version: runtime.electronVersion,
    },
    node: {
      version: runtime.nodeVersion,
      arch: runtime.arch,
      platform: runtime.platform,
    },
    scope: {
      electronRunAsNode: true,
      guiOpened: false,
      networkUsed: false,
      qqIntegration: 'not-verified',
      userCredentialsRead: false,
      fixedTimeoutMs: PROCESS_TIMEOUT_MS,
    },
    isolatedPaths: {
      dataRoot,
      runDirectory,
      dshHome,
      dshRoostData,
      roostHome,
      temporaryDirectory,
      databasePath,
      esmPath,
      childScriptPath,
      childArgument: childMarker,
    },
    processes: {
      sqliteWrite: first,
      sqliteRead: second,
    },
    checks,
    summary,
    limitations: [
      'The probe does not launch the Electron GUI.',
      'The probe verifies fetch and WebSocket availability without making network requests.',
      'The probe does not establish model or QQ integration success.',
      'System Node substitution proves only the orchestration flow, not Electron RunAsNode compatibility.',
      'Native addon require checks are isolated per module; a failed module does not suppress other results.',
    ],
  };
}

export async function main(argv = process.argv.slice(2)) {
  const parsed = parseArguments(argv);
  if (parsed.help) {
    return { report: null, outputPath: null, exitCode: 0, text: `${usage()}\n` };
  }
  let report;
  try {
    report = await runProbe(parsed);
  } catch (error) {
    report = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      status: 'failed',
      outcome: 'failed',
      runtime: {
        runtimeKind: 'unknown',
        evidenceKind: 'not-verified',
        electronVersion: null,
        nodeVersion: null,
        arch: null,
        requestedElectronPath: parsed.electron,
      },
      scope: {
        electronRunAsNode: true,
        guiOpened: false,
        networkUsed: false,
        qqIntegration: 'not-verified',
        userCredentialsRead: false,
        fixedTimeoutMs: PROCESS_TIMEOUT_MS,
      },
      error: safeError(error),
      summary: { passed: 0, failed: 1, notVerified: 0 },
    };
  }
  const content = `${JSON.stringify(report, null, 2)}\n`;
  await mkdir(dirname(parsed.out), { recursive: true });
  await writeFile(parsed.out, content, 'utf8');
  return {
    report,
    outputPath: parsed.out,
    exitCode: report.status === 'failed' ? 1 : 0,
    text: content,
  };
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main()
    .then((result) => {
      process.stdout.write(result.text);
      process.exitCode = result.exitCode;
    })
    .catch((error) => {
      process.stderr.write(`probe-electron-node: ${error.message}\n${usage()}\n`);
      process.exitCode = 1;
    });
}
