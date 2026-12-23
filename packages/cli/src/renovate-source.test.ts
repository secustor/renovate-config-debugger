import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { tarball } from "../test/tarball";
import { loadRenovateSource, userRegistry } from "./renovate-source";

const { data, integrity } = tarball([
  { path: "package/dist/index.js", text: "source" },
  { path: "package/package.json", text: "{}" },
]);
const REF = { renovateVersion: "1.2.3", integrity };

let home: string;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "rcd-source-"));
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(new Response(data)));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(home, { recursive: true, force: true });
});

test("downloads once, then answers from the cache, which holds one version", async () => {
  const cache = join(home, "renovate-config-debugger");
  const env = { XDG_CACHE_HOME: home };
  await loadRenovateSource(REF, env);
  await writeFile(join(cache, "renovate-1.2.2.tgz"), "old");
  await rm(join(cache, "renovate-1.2.3.tgz"));
  await loadRenovateSource(REF, env);
  expect(await readdir(cache)).toEqual(["renovate-1.2.3.tgz"]);
  const files = await loadRenovateSource(REF, env);
  expect(Object.fromEntries(files)).toEqual({ "dist/index.js": "source" });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const [url, options] = fetchMock.mock.calls[0] ?? [];
  expect(String(url)).toBe("https://registry.npmjs.org/renovate/-/renovate-1.2.3.tgz");
  expect(options).toMatchObject({ redirect: "error" });
});

test("a changed cache file is downloaded again, and a changed download is refused", async () => {
  const env = { XDG_CACHE_HOME: home };
  await loadRenovateSource(REF, env);
  const cached = join(home, "renovate-config-debugger", "renovate-1.2.3.tgz");
  await writeFile(cached, "changed");
  await loadRenovateSource(REF, env);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  await writeFile(cached, "changed");
  fetchMock.mockImplementation(() => Promise.resolve(new Response("other")));
  await expect(loadRenovateSource(REF, env)).rejects.toThrow("integrity mismatch");
});

test("offline, and on an HTTP error, it says what is missing", async () => {
  fetchMock.mockRejectedValue(
    new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND") }),
  );
  await expect(loadRenovateSource(REF, {})).rejects.toThrow(
    /source is not available: could not download .*fetch failed \(getaddrinfo ENOTFOUND\)/,
  );
  fetchMock.mockImplementation(() => Promise.resolve(new Response("", { status: 401 })));
  await expect(loadRenovateSource(REF, {})).rejects.toThrow("HTTP 401");
});

test("uses the registry from the environment, then from the user's own .npmrc", async () => {
  await writeFile(join(home, ".npmrc"), "//x/:_authToken=t\nregistry=https://u:p@${HOST}/npm\n");
  const env = { HOME: home, HOST: "mirror.example.com" };
  expect((await userRegistry(env)).href).toBe("https://mirror.example.com/npm/");
  const url = await userRegistry({ ...env, npm_config_registry: "https://env.example.com" });
  expect(url.href).toBe("https://env.example.com/");
  await expect(userRegistry({ npm_config_registry: "file:///etc/" })).rejects.toThrow("http(s)");
});
