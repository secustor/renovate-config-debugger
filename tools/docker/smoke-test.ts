#!/usr/bin/env node
/**
 * Roadmap 043 — starts both self-host images the way a restricted Kubernetes
 * cluster would and checks what they serve.
 *
 *   node tools/docker/smoke-test.ts <app-image> <oauth-proxy-image>
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const RESTRICTED = [
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  "--read-only",
  "--tmpfs=/tmp",
  "--sysctl=net.ipv4.ip_unprivileged_port_start=1024",
];

function docker(...args: string[]): string {
  const { error, status, stdout, stderr } = spawnSync("docker", args, { encoding: "utf8" });
  if (error) {
    throw error;
  }
  if (status !== 0) {
    throw new Error(`docker ${args.join(" ")} failed:\n${stderr}`);
  }
  return stdout.trim();
}

/** Any HTTP status counts as up: the proxy refuses a request without an Origin. */
async function waitUntilUp(url: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(2000) });
      return;
    } catch {
      await sleep(500);
    }
  }
  throw new Error(`nothing answers on ${url}`);
}

interface Scenario {
  name: string;
  image: string;
  port: number;
  args?: string[];
  check: (url: string) => Promise<void>;
}

async function run({ name, image, port, args = [], check }: Scenario): Promise<void> {
  const container = docker("run", "-d", `-p=127.0.0.1::${port}`, ...RESTRICTED, ...args, image);
  try {
    const url = `http://${docker("port", container, `${port}/tcp`).split("\n")[0]}`;
    await waitUntilUp(url);
    await check(url);
    console.log(`ok: ${name}`);
  } catch (error) {
    // Containers log to both streams, and the entrypoint's errors are on stderr.
    spawnSync("docker", ["logs", container], { stdio: "inherit" });
    throw new Error(`smoke test failed: ${name}`, { cause: error });
  } finally {
    docker("rm", "-f", container);
  }
}

const [app, proxy] = process.argv.slice(2);
if (!app || !proxy) {
  throw new Error("usage: node tools/docker/smoke-test.ts <app-image> <oauth-proxy-image>");
}

for (const image of [app, proxy]) {
  const user = docker("image", "inspect", image, "--format={{.Config.User}}");
  assert.match(user, /^[1-9]\d*$/, `${image}: USER must be a numeric non-root id`);
}

await run({
  name: "app, unconfigured",
  image: app,
  port: 8080,
  check: async (url) => {
    const index = await fetch(url);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /<script/);
    const stub = await fetch(`${url}/rcd-config.js`);
    assert.equal(stub.status, 200);
    assert.match(await stub.text(), /Deployment-time config/);
  },
});

// The image's own user, and an arbitrary one as OpenShift assigns it.
for (const user of ["101", "1000680000:0"]) {
  await run({
    name: `app with sign-in, user ${user}`,
    image: app,
    port: 8080,
    args: [
      `--user=${user}`,
      "--env=RCD_GITHUB_CLIENT_ID=smoke-id",
      "--env=RCD_OAUTH_WORKER_URL=http://localhost:8788",
    ],
    check: async (url) => {
      const config = await fetch(`${url}/rcd-config.js`);
      assert.equal(config.status, 200);
      assert.equal(config.headers.get("cache-control"), "no-cache");
      assert.match(await config.text(), /clientId: "smoke-id"/);
    },
  });
}

await run({
  name: "oauth-proxy",
  image: proxy,
  port: 8788,
  check: async (url) => {
    const response = await fetch(url, { method: "POST" });
    assert.equal(response.status, 403, "a request without an Origin must be refused");
  },
});
