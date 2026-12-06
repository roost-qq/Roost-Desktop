import assert from "node:assert/strict";
import test from "node:test";
import { win32 } from "node:path";
import {
  PathService,
  PathServiceError,
  type PathServiceOptions,
} from "../main/path-service.ts";

const INSTALLATION_DIRECTORY = "C:\\Program Files\\Roost Desktop";

function makeOptions(
  overrides: Partial<PathServiceOptions> = {},
): PathServiceOptions {
  return {
    environment: {
      LOCALAPPDATA: "C:\\Users\\张 海枫\\AppData\\Local",
      SystemRoot: "C:\\Windows",
    },
    installationDirectory: INSTALLATION_DIRECTORY,
    diagnosticId: "test:path-service",
    ...overrides,
  };
}

test("resolves Chinese and space-containing LOCALAPPDATA paths without DSH fallback", () => {
  const environment = {
    LOCALAPPDATA: "C:\\Users\\张 海枫\\AppData\\Local 数据",
    HOME: "C:\\Users\\张 海枫",
    USERPROFILE: "C:\\Users\\张 海枫",
    DSH_HOME: "C:\\Users\\张 海枫\\.dsh",
    DSH_ROOST_DATA: "C:\\Users\\张 海枫\\.dsh\\dsh-roost",
    ROOST_HOME: "C:\\Users\\张 海枫\\.dsh\\services\\roost",
    SystemRoot: "C:\\Windows",
    KEEP_ME: "preserved",
  };

  const paths = PathService.resolve(makeOptions({ environment }));
  const dataRoot = "C:\\Users\\张 海枫\\AppData\\Local 数据\\RoostDesktop";

  assert.equal(paths.dataRoot, dataRoot);
  assert.equal(paths.shell, win32.join(dataRoot, "shell"));
  assert.equal(paths.dshHome, win32.join(dataRoot, "dsh-home"));
  assert.equal(paths.dshRoostData, win32.join(dataRoot, "dsh-roost"));
  assert.equal(paths.roostHome, win32.join(dataRoot, "services", "roost"));
  assert.equal(paths.desktop, win32.join(dataRoot, "desktop"));
  assert.equal(paths.logs, win32.join(dataRoot, "logs"));
  assert.equal(paths.backups, win32.join(dataRoot, "backups"));
  assert.equal(paths.staging, win32.join(dataRoot, "staging"));
  assert.equal(paths.updates, win32.join(dataRoot, "updates"));
  assert.equal(paths.childEnvironment.DSH_HOME, paths.dshHome);
  assert.equal(paths.childEnvironment.DSH_ROOST_DATA, paths.dshRoostData);
  assert.equal(paths.childEnvironment.ROOST_HOME, paths.roostHome);
  assert.notEqual(paths.childEnvironment.DSH_HOME, environment.DSH_HOME);
  assert.equal(paths.childEnvironment.KEEP_ME, "preserved");
  assert.equal(paths.childEnvironment.SystemRoot, environment.SystemRoot);
  assert.equal(environment.DSH_HOME, "C:\\Users\\张 海枫\\.dsh");
  assert.equal(Object.isFrozen(paths), true);
  assert.equal(Object.isFrozen(paths.childEnvironment), true);
});

test("uses an explicit absolute custom root verbatim instead of LOCALAPPDATA", () => {
  const paths = PathService.resolve(
    makeOptions({
      dataRoot: "F:\\Roost 数据\\中文 工作区",
      environment: {
        LOCALAPPDATA: "C:\\Users\\张 海枫\\AppData\\Local",
      },
    }),
  );

  assert.equal(paths.dataRoot, "F:\\Roost 数据\\中文 工作区");
  assert.equal(
    paths.dshHome,
    "F:\\Roost 数据\\中文 工作区\\dsh-home",
  );
  assert.equal(
    paths.roostHome,
    "F:\\Roost 数据\\中文 工作区\\services\\roost",
  );
});

test("creates an independent child environment with canonical product paths", () => {
  const environment = {
    DSH_HOME: "D:\\unrelated-dsh",
    dsh_roost_data: "D:\\unrelated-roost-data",
    Roost_Home: "D:\\unrelated-roost-home",
    LOCALAPPDATA: "C:\\Users\\张 海枫\\AppData\\Local",
    PATH: "C:\\bin",
  };

  const paths = PathService.resolve(makeOptions({ environment }));

  assert.deepEqual(paths.environmentOverrides, {
    DSH_HOME: paths.dshHome,
    DSH_ROOST_DATA: paths.dshRoostData,
    ROOST_HOME: paths.roostHome,
  });
  assert.equal(paths.childEnvironment.DSH_HOME, paths.dshHome);
  assert.equal(paths.childEnvironment.DSH_ROOST_DATA, paths.dshRoostData);
  assert.equal(paths.childEnvironment.ROOST_HOME, paths.roostHome);
  assert.equal(paths.childEnvironment.dsh_roost_data, undefined);
  assert.equal(paths.childEnvironment.Roost_Home, undefined);
  assert.equal(paths.childEnvironment.PATH, environment.PATH);
  assert.equal(paths.childEnvironment.LOCALAPPDATA, environment.LOCALAPPDATA);
});

test("rejects missing LOCALAPPDATA instead of falling back to a home directory", () => {
  assert.throws(
    () =>
      PathService.resolve(
        makeOptions({
          environment: {
            HOME: "C:\\Users\\张 海枫",
            USERPROFILE: "C:\\Users\\张 海枫",
          },
        }),
      ),
    (error: unknown) => {
      assert.ok(error instanceof PathServiceError);
      assert.equal(error.code, "PATH_INVALID");
      assert.equal(error.stage, "startup");
      assert.equal(error.retryable, false);
      assert.equal(error.diagnosticId, "test:path-service");
      assert.match(error.reason, /LOCALAPPDATA/);
      return true;
    },
  );
});

test("rejects relative data and installation roots", () => {
  for (const overrides of [
    { dataRoot: "relative\\RoostData" },
    { installationDirectory: "relative\\Roost Desktop" },
    {
      environment: { LOCALAPPDATA: "relative\\LocalAppData" },
    },
  ] satisfies readonly Partial<PathServiceOptions>[]) {
    assert.throws(
      () => PathService.resolve(makeOptions(overrides)),
      (error: unknown) =>
        error instanceof PathServiceError && error.code === "PATH_INVALID",
    );
  }
});

test("rejects business data roots that overlap the installation directory", () => {
  for (const dataRoot of [
    INSTALLATION_DIRECTORY,
    `${INSTALLATION_DIRECTORY}\\user-data`,
    "C:\\Program Files",
  ]) {
    assert.throws(
      () =>
        PathService.resolve(
          makeOptions({
            dataRoot,
            environment: {},
          }),
        ),
      (error: unknown) => {
        assert.ok(error instanceof PathServiceError);
        assert.equal(error.code, "INSTALL_DATA_CONFLICT");
        assert.equal(error.details?.installationDirectory, INSTALLATION_DIRECTORY);
        assert.equal(error.details?.dataRoot, dataRoot);
        return true;
      },
    );
  }
});
