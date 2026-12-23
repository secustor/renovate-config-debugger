import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { serveStdio, type StdioServerHandle } from "@modelcontextprotocol/server/stdio";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getPresetAuth, setPresetAuth } from "@renovate-config-debugger/engine";
import pkg from "../../package.json";
import { createMcpServer } from "./server";
import { RESULT_BUDGET_BYTES } from "./result";
import { DEFAULT_RUN_LIMIT, RunStore } from "./run-store";
import { recordingIo } from "../../test/harness";

/**
 * Roadmap 060: the tool surface, driven through a real MCP client over the
 * SDK's in-memory transport pair — so the schemas, the handlers and the
 * result shapes are exercised exactly as a client would.
 *
 * Under SDK v2 the server side is the PRODUCTION entry point — `serveStdio`
 * over that in-memory pair rather than over a process's stdio — because the
 * entry, not the server, owns the era decision. So the suite drives the exact
 * wiring `rcd mcp` does, including the choice between the 2026-07-28 protocol
 * and the legacy 2025-era handshake. The v2 client negotiates `legacy` unless
 * told otherwise, so every test below is a legacy-era run; "the tool surface"
 * adds one that pins 2026-07-28, and `test/bin.test.ts` proves the legacy era
 * over a real pipe.
 *
 * Thin, like the CLI's own tests: the answers themselves come from the shared
 * projection modules the subcommands use, and the engine's golden↔shimmed
 * suite owns the semantics underneath. What is NOT thin is the property tests
 * below — size budget, strictness, the credential guard — because those are
 * this transport's own failure modes.
 */

const CONFIG = '{"extends":[":dependencyDashboard"],"labels":["deps"]}';
const GROUPED =
  '{"labels":["deps"],"packageRules":[{"matchPackageNames":["react"],"groupName":"react"}]}';
/** One AUTHORED update-type block (roadmap 048): a minor update flattens it
 *  up, a major one drops it without applying — the two readings an empty
 *  `flattened.merged` could not tell apart. */
const AUTOMERGE_MINOR = JSON.stringify({
  labels: ["deps"],
  minor: { automerge: true },
  packageRules: [{ matchPackageNames: ["react"], groupName: "react monorepo" }],
});
/** The big one — every size assertion in this file is measured against it. */
const RECOMMENDED = '{"extends":["config:recommended"],"labels":["deps"]}';
/** Bigger still: `config:best-practices` extends `config:recommended` and adds
 *  its own rules — the run roadmap 073's acceptance criteria are stated over. */
const BEST_PRACTICES = '{"extends":["config:best-practices"],"labels":["deps"]}';
/** The documented honest-error case: `conda`'s parser is a ~3 MB WASM module
 *  the browser build excludes, so `matchCurrentVersion` THROWS — a clause error
 *  on a rule whose verdict is a plain `no-match`. */
const CONDA_RULES = JSON.stringify({
  packageRules: [
    { matchCurrentVersion: ">=1.0", labels: ["conda"] },
    { matchPackageNames: ["react"], groupName: "react monorepo" },
  ],
});
/** The same at scale, plus ONE rule of the caller's own — the shape the
 *  packageRules provenance answer is about: 713 preset rules, then yours. */
const RECOMMENDED_PLUS_RULE = JSON.stringify({
  extends: ["config:recommended"],
  packageRules: [{ matchPackageNames: ["react"], groupName: "react" }],
});
/**
 * A rule-scoped validator ERROR, with a preset ahead of it so the two index
 * schemes differ: `:disablePeerDependencies` contributes merged rule 0, so the
 * `packageRules[1]` the validator names is merged rule 2.
 */
const BAD_SECOND_RULE = JSON.stringify({
  extends: [":disablePeerDependencies"],
  packageRules: [
    { matchPackageNames: ["react"], groupName: "react" },
    { matchPackageNames: ["*", "lodash"], groupName: "everything" },
  ],
});
/** One rule of each kind against `react`: a preset rule that fails on an unset
 *  depType, a matching one, one that fails on an unset sourceUrl, and a genuine
 *  mismatch — the CLI's `mixed-rules.json` fixture, inline. */
const MIXED_RULES = JSON.stringify({
  extends: [":disablePeerDependencies"],
  packageRules: [
    { matchPackageNames: ["react"], groupName: "react monorepo" },
    { matchSourceUrls: ["https://github.com/facebook/react"], labels: ["upstream"] },
    { matchPackageNames: ["lodash"], labels: ["utils"] },
  ],
});

/** The revision the modern era negotiates. */
const MODERN_PROTOCOL_VERSION = "2026-07-28";

let client: Client;
let close: () => Promise<void>;

interface ConnectOptions {
  env?: Record<string, string | undefined>;
  /** Omitted: the client's default, the 2025-era `initialize` handshake. */
  era?: "modern";
  /** A store the test can read back — what the server HELD, not what it answered. */
  store?: RunStore;
}

async function connect(options?: ConnectOptions): Promise<void> {
  const io = recordingIo(options?.env ? { env: options.env } : undefined);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  // One factory, both eras — the entry pins ONE instance per connection.
  const handle: StdioServerHandle = serveStdio(
    () => createMcpServer(io, options?.store ? { store: options.store } : undefined),
    { transport: serverTransport },
  );
  client = new Client(
    { name: "test", version: "0" },
    options?.era === "modern"
      ? { versionNegotiation: { mode: { pin: MODERN_PROTOCOL_VERSION } } }
      : {},
  );
  await client.connect(clientTransport);
  close = async () => {
    await client.close();
    await handle.close();
  };
}

interface ToolText {
  isError?: boolean;
  content: { type: string; text: string }[];
}

/** The raw text a tool answered with — what the model's context actually pays for. */
async function callText(name: string, args: Record<string, unknown>): Promise<string> {
  const result = (await client.callTool({ name, arguments: args })) as ToolText;
  const text = result.content[0]?.text ?? "";
  if (result.isError) {
    throw new Error(text);
  }
  return text;
}

/** The one JSON document every tool answers with. */
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  return JSON.parse(await callText(name, args)) as unknown;
}

async function runConfig(content: string): Promise<string> {
  const summary = (await call("run_config", { fileName: "renovate.json", content })) as {
    runId: string;
  };
  return summary.runId;
}

beforeEach(() => connect());
afterEach(async () => {
  vi.unstubAllGlobals();
  await close();
});

describe("tool surface", () => {
  test("advertises every tool the roadmap names, with its domain hints", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).toSorted()).toEqual([
      "check_versions",
      "compare_simulations",
      "explain_message",
      "extract_deps",
      "get_datasource_facts",
      "get_final_config",
      "get_option_docs",
      "get_preset_node",
      "get_preset_tree",
      "get_provenance",
      "get_resolved_config",
      "run_config",
      "search_renovate_source",
      "simulate",
      "simulate_group",
    ]);
    const node = tools.find((t) => t.name === "get_preset_node");
    expect(node?.description).toContain("one node at a time");
  });

  test("the workflow is in `instructions`, and the server names its own version", () => {
    const info = client.getServerVersion();
    expect(info?.name).toBe("renovate-config-debugger");
    // The SERVER's version, by convention — Renovate's lives in the title.
    expect(info?.version).toBe(pkg.version);
    expect(info?.title).toMatch(/^Renovate Config Debugger \(Renovate \d+\./);
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toContain("run_config FIRST");
    expect(instructions).toContain("compare_simulations");
    expect(instructions).toContain("extract_deps");
    // A paragraph, not a manual.
    expect(instructions.length).toBeLessThan(1_350);
  });

  test("every tool declares itself read-only; only two reach the network", async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      expect(tool.annotations?.destructiveHint, tool.name).toBe(false);
      expect(tool.annotations?.openWorldHint, tool.name).toBe(
        ["run_config", "search_renovate_source"].includes(tool.name),
      );
      expect(tool.annotations?.idempotentHint, tool.name).toBe(tool.name !== "run_config");
    }
  });

  /**
   * Every other test here drives the 2025-era `initialize` handshake (the v2
   * client's default), which is what today's hosts speak; this one pins
   * 2026-07-28, so ONE process provably answers both. The entry decides per
   * connection off the same factory and the same registrations, so what is
   * worth asserting is that the surface and the answers do not move with it.
   */
  test("the same server answers the 2026-07-28 era, not just the legacy handshake", async () => {
    await close();
    await connect({ era: "modern" });
    expect(client.getProtocolEra()).toBe("modern");
    expect(client.getNegotiatedProtocolVersion()).toBe(MODERN_PROTOCOL_VERSION);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).toSorted()).toEqual([
      "check_versions",
      "compare_simulations",
      "explain_message",
      "extract_deps",
      "get_datasource_facts",
      "get_final_config",
      "get_option_docs",
      "get_preset_node",
      "get_preset_tree",
      "get_provenance",
      "get_resolved_config",
      "run_config",
      "search_renovate_source",
      "simulate",
      "simulate_group",
    ]);

    // A whole drill-down, not just a handshake: the held run survives the era.
    const runId = await runConfig(CONFIG);
    const entry = (await call("get_provenance", { runId, key: "labels" })) as { winner: string };
    expect(entry.winner).toBe("repo");
    // The strictness the tool descriptions promise is schema-level, so it has
    // to hold on both wires.
    await expect(call("get_preset_tree", { runId, dept: 3 })).rejects.toThrow(/dept/);
  });
});

describe("run_config", () => {
  test("returns a handle and a summary, not the trace", async () => {
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: CONFIG,
    })) as Record<string, unknown>;
    expect(summary.runId).toBe("run-1");
    expect(summary.accepted).toBe(true);
    expect(summary.digest).toContain("Renovate accepted this config");
    expect(summary.treeSummary).toMatchObject({ resolved: 1 });
    expect(summary).not.toHaveProperty("events");
    expect(summary).not.toHaveProperty("finalConfig");
  });

  test("targetVersion adds what that Renovate version does not have", async () => {
    const config = { content: '{"extends":["workarounds:guavaVariants"]}' };
    const summary = await call("run_config", { ...config, targetVersion: "44.186.3" });
    expect(summary).toMatchObject({
      versionGaps: { gaps: [expect.stringContaining("workarounds:guavaVariants")] },
    });
    expect(await call("run_config", config)).not.toHaveProperty("versionGaps");
    await expect(callText("run_config", { ...config, targetVersion: "44" })).rejects.toThrow(
      "major.minor.patch",
    );
  });

  /** Replay-04 (both MCP experts): a runId silently evicted mid-session cost a
   *  call each — the retention policy must be visible BEFORE the eviction. */
  test("the answer states the retention policy, and warns at capacity", async () => {
    await close();
    await connect({ store: new RunStore(2) });
    const first = (await call("run_config", { fileName: "renovate.json", content: CONFIG })) as {
      runId: string;
      held: { runIds: string[]; limit: number; note?: string };
    };
    expect(first.held.limit).toBe(2);
    expect(first.held.runIds).toEqual([first.runId]);
    expect(first.held.note).toBeUndefined();

    const second = (await call("run_config", { fileName: "renovate.json", content: CONFIG })) as {
      runId: string;
      held: { runIds: string[]; note?: string };
    };
    // At capacity: the oldest-first list names what the next run_config
    // evicts, and the note says so in words.
    expect(second.held.runIds).toEqual([first.runId, second.runId]);
    expect(second.held.note).toContain(`the next run_config evicts ${first.runId}`);
    expect(second.held.note).toContain("fresh");
  });

  test("a config Renovate would refuse says so instead of failing", async () => {
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: '{"labels":5}',
    })) as { accepted: boolean; errors: { message: string }[] };
    expect(summary.accepted).toBe(false);
    expect(summary.errors[0]?.message).toContain("labels");
  });

  test("the withheld-credentials note names THIS transport's opt-ins, not the CLI flags", async () => {
    await close();
    await connect({ env: { GITHUB_TOKEN: "gh-token" } });
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: "{}",
      globalConfig: { endpoint: "https://not-mine.example/api/v3/" },
    })) as { notes?: string[] };
    const note = summary.notes?.join(" ") ?? "";
    expect(note).toContain("credentials withheld");
    expect(note).toContain("trustEndpoints: true");
    // The caller named no endpoint, so `platformOverride` would resolve right
    // back to the global config's — the note must not send them there.
    expect(note).not.toContain("platformOverride: true");
    expect(note).not.toContain("--trust-endpoints");
  });

  /** The layer guard the CLI's `--global-config` has always had: the record
   *  schema drops a TOP-LEVEL `__proto__`, so the case that reached the
   *  pipeline over MCP alone is a nested one. `JSON.parse`, not a literal — a
   *  literal cannot express an own `__proto__` data property (roadmap 030). */
  test("a polluted config layer is rejected here as it is on the CLI", async () => {
    await expect(
      call("run_config", {
        fileName: "renovate.json",
        content: CONFIG,
        globalConfig: JSON.parse('{"packageRules":[{"__proto__":{"x":1}}]}') as unknown,
      }),
    ).rejects.toThrow(/globalConfig must be a JSON object/);
  });
});

describe("credential isolation", () => {
  /**
   * The race the endpoint guard used to lose. Handlers run CONCURRENTLY, so a
   * trusted run installing tokens while an untrusted run is still fetching
   * presets would put those tokens on the untrusted run's remaining requests —
   * to the endpoint that config chose. The credentials now travel on the
   * pipeline input, so no run can observe another's.
   */
  test("two interleaved runs: no request carries the other run's token", async () => {
    await close();
    await connect({ env: { GITHUB_TOKEN: "gh-token" } });
    const before = getPresetAuth();
    const requests: { url: string; authorization: string | null }[] = [];
    vi.stubGlobal("fetch", (input: unknown, init?: RequestInit) => {
      requests.push({
        url: String(input),
        authorization: new Headers(init?.headers).get("authorization"),
      });
      return Promise.resolve(new Response("not found", { status: 404 }));
    });
    const [untrusted, trusted] = await Promise.all([
      call("run_config", {
        fileName: "renovate.json",
        content: '{"extends":["github>attacker/untrusted"]}',
        globalConfig: { endpoint: "https://not-mine.example/api/v3/" },
      }),
      call("run_config", {
        fileName: "renovate.json",
        content: '{"extends":["github>mine/trusted"]}',
        trustEndpoints: true,
      }),
    ]);
    expect((untrusted as { notes?: string[] }).notes?.join(" ")).toContain("credentials withheld");
    expect(trusted).not.toHaveProperty("notes");

    const forUntrusted = requests.filter((r) => r.url.includes("attacker"));
    const forTrusted = requests.filter((r) => r.url.includes("mine"));
    expect(forUntrusted.length).toBeGreaterThan(0);
    expect(forTrusted.length).toBeGreaterThan(0);
    // The whole point: the run whose config chose the endpoint never sent a
    // token, no matter what the concurrent trusted run installed.
    expect(forUntrusted.map((r) => r.authorization)).toEqual(forUntrusted.map(() => null));
    expect(forTrusted.map((r) => r.authorization)).toEqual(forTrusted.map(() => "Bearer gh-token"));
    // Module state is exactly what it was: a run owns its auth for the length
    // of its own queued task and hands it back.
    expect(getPresetAuth()).toEqual(before);
  });

  /**
   * M3 (roadmap 068). The guard used to inspect the GLOBAL CONFIG only — but
   * `endpoint` is also a parameter of this tool, and over MCP the model fills
   * it in, plausibly from text in the repository it was asked to inspect.
   * `run_config({content: '{"extends":["local>me/presets"]}', endpoint:
   * "https://ghe.attacker.example/api/v3/"})` sent RCD_GITHUB_TOKEN there with
   * no opt-in at all. The CLI is unaffected: a person typed the flag.
   */
  test("an endpoint the CALLER chose withholds tokens until it is vouched for", async () => {
    await close();
    await connect({ env: { GITHUB_TOKEN: "gh-token" } });
    const requests: { url: string; authorization: string | null }[] = [];
    vi.stubGlobal("fetch", (input: unknown, init?: RequestInit) => {
      requests.push({
        url: String(input),
        authorization: new Headers(init?.headers).get("authorization"),
      });
      return Promise.resolve(new Response("not found", { status: 404 }));
    });
    const args = {
      fileName: "renovate.json",
      content: '{"extends":["github>elsewhere/presets"]}',
      endpoint: "https://ghe.attacker.example/api/v3/",
    };

    const guarded = (await call("run_config", args)) as { notes?: string[] };
    expect(guarded.notes?.join(" ")).toContain("credentials withheld");
    // `platformOverride` is NOT the opt-in here: it only decides whose
    // endpoint wins, and both candidates are values this caller supplied.
    const overridden = (await call("run_config", { ...args, platformOverride: true })) as {
      notes?: string[];
    };
    expect(overridden.notes?.join(" ")).toContain("credentials withheld");
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.map((r) => r.authorization)).toEqual(requests.map(() => null));

    requests.length = 0;
    const vouched = (await call("run_config", { ...args, trustEndpoints: true })) as {
      notes?: string[];
    };
    expect(vouched).not.toHaveProperty("notes");
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((r) => r.authorization === "Bearer gh-token")).toBe(true);
  });

  test("a run never installs its credentials outside the engine's queue", async () => {
    await close();
    await connect({ env: { GITHUB_TOKEN: "gh-token" } });
    setPresetAuth({});
    await runConfig(CONFIG);
    expect(getPresetAuth()).toEqual({});
  });
});

describe("drill-down", () => {
  test("the tree comes without bodies; a body is one node at a time", async () => {
    const runId = await runConfig(CONFIG);
    const tree = (await call("get_preset_tree", { runId })) as {
      root: { children: { name: string }[] };
    };
    expect(tree.root.children[0]?.name).toBe(":dependencyDashboard");
    expect(JSON.stringify(tree)).not.toContain("dependencyDashboardTitle");

    const node = (await call("get_preset_node", {
      runId,
      node: ":dependencyDashboard",
      body: "input",
    })) as { input: { dependencyDashboard: unknown } };
    expect(node.input.dependencyDashboard).toEqual({ enabled: true });
  });

  test("a node's own children are one level, not zero — depth is relative to the query", async () => {
    // Regression: get_preset_node used to pass viewOf an ABSOLUTE depth limit
    // of 1, but config:recommended already sits at depth 1 (root is depth 0),
    // so every real preset was cut before its children ever showed.
    const runId = await runConfig(RECOMMENDED);
    const node = (await call("get_preset_node", {
      runId,
      node: "config:recommended",
    })) as {
      node: {
        children?: { name: string; children?: unknown; childrenOmitted?: number }[];
        childrenOmitted?: number;
      };
    };
    expect(node.node.childrenOmitted).toBeUndefined();
    expect(node.node.children).toBeDefined();
    const children = node.node.children ?? [];
    expect(children.length).toBeGreaterThan(0);
    expect(children.map((c) => c.name)).toContain(":dependencyDashboard");
    // One level only: a grandchild-bearing child summarizes its own children
    // as childrenOmitted rather than recursing into them.
    const grandparent = children.find((c) => c.name === "group:monorepos");
    expect(grandparent?.children).toBeUndefined();
    expect(grandparent?.childrenOmitted).toBeGreaterThan(0);
  });

  test("provenance answers who set a key", async () => {
    const runId = await runConfig(CONFIG);
    const entry = (await call("get_provenance", { runId, key: "labels" })) as {
      winner: string;
      chain: { layer: string }[];
    };
    expect(entry.winner).toBe("repo");
    expect(entry.chain.length).toBeGreaterThan(0);
  });

  /**
   * Roadmap 068 (2 persona sessions + the review): provenance answers "which
   * LAYER set this", and both personas read a static winner as "the value
   * Renovate will use" for an update a packageRule actually overrides.
   */
  test("a key packageRules can also set says so, and points at the simulator", async () => {
    const runId = await runConfig(GROUPED);
    const grouped = (await call("get_provenance", { runId, key: "groupName" })) as {
      note?: string;
    };
    expect(grouped.note).toContain("1 packageRule can set `groupName` per-dependency");
    expect(grouped.note).toContain("Simulate a dependency");
    // A key no rule touches carries no such caveat.
    const labels = (await call("get_provenance", { runId, key: "labels" })) as { note?: string };
    expect(labels.note).toBeUndefined();
  });

  /**
   * Roadmap 071: the two narrowings the ranges point at. The ranges answer
   * "which layer", `rule` answers "what does rule N say" without shipping 714
   * bodies, and `source` answers "just mine".
   *
   * `rule` names the WRITING body, not the extend the rule arrived through:
   * `config:recommended` writes none of its ~730 rules itself, and citing it
   * as `packageRules[300]` of a preset whose own body has no rule 300 is two
   * wrong halves of one citation.
   */
  test("`rule` returns one merged rule's body, its writer and its index there", async () => {
    const runId = await runConfig(RECOMMENDED_PLUS_RULE);
    const mid = (await call("get_provenance", { runId, key: "packageRules", rule: 300 })) as {
      index: number;
      layer: string;
      sourceIndex: number;
      citation: string;
      rule: Record<string, unknown>;
    };
    expect(mid.index).toBe(300);
    // A nested preset of `config:recommended`, and rule 300 is inside its own
    // (much shorter) body — the two halves name the same config.
    expect(mid.layer).toMatch(/^preset \S/);
    expect(mid.layer).not.toBe("preset config:recommended");
    expect(mid.sourceIndex).toBeLessThan(300);
    expect(mid.citation).toContain(`packageRules[${mid.sourceIndex}] of ${mid.layer}`);
    expect(mid.rule).toBeTypeOf("object");

    // The caller's own rule, cited in the index scheme they wrote it in.
    const total = (
      (await call("get_provenance", { runId, key: "packageRules" })) as { total: number }
    ).total;
    const own = (await call("get_provenance", {
      runId,
      key: "packageRules",
      rule: total - 1,
    })) as { layer: string; sourceIndex: number; citation: string; rule: unknown };
    expect(own).toMatchObject({ layer: "repo", sourceIndex: 0 });
    expect(own.citation).toContain("packageRules[0]");
    expect(own.rule).toEqual({ matchPackageNames: ["react"], groupName: "react" });
  });

  test("`rule` on a key that is not the rule array names the parameter", async () => {
    const runId = await runConfig(GROUPED);
    await expect(call("get_provenance", { runId, key: "labels", rule: 0 })).rejects.toThrow(
      /`rule`/,
    );
    await expect(call("get_provenance", { runId, key: "labels", source: "repo" })).rejects.toThrow(
      /`source`/,
    );
  });

  test("`source` scopes the ranges to one class of layer, indexes unchanged", async () => {
    const runId = await runConfig(RECOMMENDED_PLUS_RULE);
    const scoped = (await call("get_provenance", {
      runId,
      key: "packageRules",
      source: "repo",
    })) as {
      total: number;
      source: string;
      contributions: { layer: string; from: number; rules?: string[] }[];
    };
    expect(scoped.source).toBe("repo");
    expect(scoped.contributions).toHaveLength(1);
    expect(scoped.contributions[0]?.layer).toBe("repo");
    // The merged index is still the merged index — scoping the view never
    // renumbers the array.
    expect(scoped.contributions[0]?.from).toBe(scoped.total - 1);
    expect(scoped.contributions[0]?.rules?.[0]).toContain(`${scoped.total - 1} matchPackageNames`);
  });

  test("the resolved document keeps internal presets by default", async () => {
    const runId = await runConfig(CONFIG);
    const output = (await call("get_resolved_config", { runId })) as {
      mode: string;
      includeDefaults: boolean;
      config: { extends: string[] };
    };
    expect(output.config.extends).toEqual([":dependencyDashboard"]);
    // The answer states the parameters that produced it, as the CLI's JSON does.
    expect(output.mode).toBe("keep-internal");
    expect(output.includeDefaults).toBe(false);
  });

  /**
   * Roadmap 070: the same two parameters on every config-shaped answer, with
   * a DIFFERENT default per tool — because the documents are different.
   * `get_final_config` is the run's whole effective config, the surface
   * someone debugs a self-hosted globalConfig layer on, so the globalOnly
   * options are the answer there and stay by default. `simulate`'s
   * per-dependency config prunes them (asserted in "simulate and compare").
   */
  test("the effective config keeps the globalOnly options — they are its answer", async () => {
    const runId = await runConfig('{"labels":["deps"]}');
    const payload = (await call("get_final_config", { runId })) as {
      finalConfig: Record<string, unknown>;
      configView: { scope: string; keys: number; droppedGlobalOnly?: number };
    };
    expect(payload.configView.scope).toBe("full");
    expect(payload.configView.droppedGlobalOnly).toBeUndefined();
    expect(payload.finalConfig).toHaveProperty("onboardingConfig");

    // A globalOnly key IS returnable here — the per-tool asymmetry, pinned.
    const keyed = (await call("get_final_config", {
      runId,
      keys: ["labels", "onboardingConfig"],
    })) as { finalConfig: Record<string, unknown>; configView: { keys: number } };
    expect(Object.keys(keyed.finalConfig).toSorted()).toEqual(["labels", "onboardingConfig"]);
    expect(keyed.configView.keys).toBe(2);

    // …and asking for this document at the other scope drops the class.
    const scoped = (await call("get_final_config", {
      runId,
      configScope: "package-rules",
    })) as { finalConfig: Record<string, unknown>; configView: { droppedGlobalOnly?: number } };
    expect(scoped.configView.droppedGlobalOnly).toBe(113);
    expect(scoped.finalConfig).not.toHaveProperty("onboardingConfig");
  });

  test("an expired or invented runId says which runs are held", async () => {
    await expect(call("get_final_config", { runId: "run-404" })).rejects.toThrow(
      /no run "run-404"/,
    );
  });
});

describe("honest empties", () => {
  test("a run that never merged says so instead of answering `{}`", async () => {
    // A parse failure stops the pipeline long before the merge stage.
    const runId = await runConfig("{ not json");
    await expect(call("get_final_config", { runId })).rejects.toThrow(
      /produced no effective config/,
    );
    await expect(call("simulate", { runId, dep: { depName: "react" } })).rejects.toThrow(
      /produced no effective config/,
    );
  });

  test("a body the run never recorded is an explicit null with a note", async () => {
    // An unknown INTERNAL preset: it fails without a network round-trip, so
    // the fixture cannot flake on a rate limit.
    const runId = await runConfig('{"extends":[":nope"]}');
    const node = (await call("get_preset_node", {
      runId,
      node: ":nope",
      body: "resolved",
    })) as { body: string; resolved: unknown; note?: string };
    expect(node.body).toBe("resolved");
    expect(node.resolved).toBeNull();
    expect(node.note).toContain("no `resolved` body");
  });
});

describe("size budget", () => {
  test("a big answer is compact, a small one is readable", async () => {
    const runId = await runConfig(CONFIG);
    expect(await callText("get_provenance", { runId, key: "labels" })).toContain("\n  ");
    const tree = await callText("get_preset_tree", { runId: await runConfig(RECOMMENDED) });
    expect(tree.length).toBeGreaterThan(4_000);
    expect(tree).not.toContain("\n");
  });

  test("keyless provenance is an index, not every chain", async () => {
    const runId = await runConfig(RECOMMENDED);
    const text = await callText("get_provenance", { runId });
    // Was ~634 kB: every non-noop chain step of every key, before and after.
    expect(text.length).toBeLessThan(10_000);
    const payload = JSON.parse(text) as {
      note: string;
      keys: { key: string; winner: string; preview: string }[];
    };
    expect(payload.note).toContain("pass `key`");
    const labels = payload.keys.find((k) => k.key === "labels");
    expect(labels).toMatchObject({ winner: "repo", preview: '["deps"]' });
    expect(labels).not.toHaveProperty("chain");
  });

  test("depth is capped, and the cap explains itself", async () => {
    const runId = await runConfig(RECOMMENDED);
    await expect(call("get_preset_tree", { runId, depth: 99 })).rejects.toThrow(
      /depth|less than or equal to 6|<=6/i,
    );
    const { tools } = await client.listTools();
    const tree = tools.find((t) => t.name === "get_preset_tree");
    expect(JSON.stringify(tree?.inputSchema)).toContain("max 6");
  });

  /**
   * Roadmap 071. This assertion used to be `truncated: true` plus the hint —
   * which passed on an answer holding 2 of 714 rules, because a chain over a
   * CONCATENATED key restates the whole merged array once per layer (733 kB)
   * and the elider could only collapse it to first-and-last.
   *
   * The projection now measures itself and degrades semantically instead, so
   * what is worth pinning is that the answer is COMPLETE: contiguous ranges
   * covering every merged index, and a mid-array rule that is findable by
   * reading rather than by counting.
   */
  test("provenance answers the packageRules question, whole", async () => {
    const runId = await runConfig(RECOMMENDED_PLUS_RULE);
    const text = await callText("get_provenance", { runId, key: "packageRules" });
    expect(text.length).toBeLessThanOrEqual(RESULT_BUDGET_BYTES);
    const payload = JSON.parse(text) as {
      truncated?: boolean;
      total: number;
      mergeSemantics: string;
      note: string;
      contributions: { layer: string; from: number; to: number; count: number; rules?: string[] }[];
    };
    // Not elided at all: the answer fits because of its shape, not its luck.
    expect(payload.truncated).toBeUndefined();
    expect(payload.mergeSemantics).toBe("concat");
    expect(payload.total).toBeGreaterThan(700);

    // Contiguous, from 0, and every merged rule accounted for.
    let next = 0;
    for (const contribution of payload.contributions) {
      expect(contribution.from).toBe(next);
      expect(contribution.count).toBe(contribution.to - contribution.from + 1);
      next = contribution.to + 1;
    }
    expect(next).toBe(payload.total);
    expect(payload.contributions.reduce((sum, c) => sum + c.count, 0)).toBe(payload.total);

    // The rule the caller WROTE is the last one, and it is named as theirs.
    const last = payload.contributions.at(-1);
    expect(last?.layer).toBe("repo");
    expect(last?.from).toBe(payload.total - 1);

    // A mid-array rule is findable by its merged index — no positional
    // counting, which is what the old `{index, layer}` list demanded.
    const lines = payload.contributions.flatMap((c) => c.rules ?? []);
    expect(lines.some((line) => line.startsWith("300 "))).toBe(true);
    expect(lines).toHaveLength(payload.total);

    // The bodies are omitted, and the note names both ways back to them.
    expect(text).not.toContain("semanticCommitType:");
    expect(payload.note).toContain("rule:");
    expect(payload.note).toContain("get_final_config");
  });

  /**
   * The other half of roadmap 071's guard. A key whose FINAL VALUE alone blows
   * the budget is not a `packageRules` case — there is no attribution to
   * compress — but losing the CHAIN to `dropLargestKeys` would drop this
   * tool's actual answer. So the value is previewed and named, and the chain
   * survives.
   */
  test("a key with an enormous value keeps its chain and previews the value", async () => {
    const runId = await runConfig(
      JSON.stringify({ labels: Array.from({ length: 8_000 }, (_, i) => `label-${i}`) }),
    );
    const payload = (await call("get_provenance", { runId, key: "labels" })) as {
      finalValue: string;
      finalValueNote?: string;
      chain?: unknown[];
    };
    expect(typeof payload.finalValue).toBe("string");
    expect(payload.finalValue).toContain("chars)");
    expect(payload.finalValueNote).toContain("get_final_config");
    expect(payload.chain).toBeDefined();
  });

  /**
   * Roadmap 073. This document is ~200 kB on a `config:recommended` run, and
   * the generic elision's answer was a `packageRules` cut to first-and-last
   * inside a document that still looked whole — neither the config nor a
   * description of it. A key INDEX is honest at any size: every option the
   * document has, the bytes its value costs, and the parameter that turns a
   * name into a value.
   */
  test("an effective config over the budget answers with its key index", async () => {
    const runId = await runConfig(RECOMMENDED);
    const payload = (await call("get_final_config", { runId })) as {
      truncated?: boolean;
      configIndex: { key: string; bytes: number }[];
      keys: number;
      configView: { scope: string };
      note: string;
    };
    // Not elided: the answer was chosen at construction, so it fits.
    expect(payload.truncated).toBeUndefined();
    expect(payload.keys).toBe(payload.configIndex.length);
    expect(payload.keys).toBeGreaterThan(100);
    // Biggest first — the reason the document does not fit is the first line of
    // the answer.
    expect(payload.configIndex[0]?.key).toBe("packageRules");
    const bytes = payload.configIndex.map((entry) => entry.bytes);
    expect(bytes).toEqual([...bytes].toSorted((a, b) => b - a));
    // Every key is NAMED, including the ones the elision used to drop whole.
    expect(payload.configIndex.map((entry) => entry.key)).toContain("labels");
    expect(payload.note).toContain('`keys: ["a", "b"]`');
    expect(payload.note).toContain("configScope");
  });

  /** …and a document that fits is still the document. */
  test("a config that fits comes back whole, index or no index", async () => {
    const runId = await runConfig(CONFIG);
    const payload = (await call("get_final_config", { runId })) as {
      finalConfig?: { labels: string[] };
      configIndex?: unknown;
    };
    expect(payload.configIndex).toBeUndefined();
    expect(payload.finalConfig?.labels).toEqual(["deps"]);
  });

  /** The elision itself is untouched — it is the transport's safety net, and
   *  `verdict: "all"` on a 714-rule simulation is where it still fires. */
  test("the elision marks what it dropped, in place", async () => {
    const runId = await runConfig(RECOMMENDED);
    const payload = (await call("simulate", {
      runId,
      dep: { depName: "react", packageName: "react" },
      verdict: "all",
    })) as {
      truncated: boolean;
      rules: { truncated: boolean; shown: number; omitted: number };
    };
    expect(payload.truncated).toBe(true);
    expect(payload.rules.truncated).toBe(true);
    expect(payload.rules.omitted).toBeGreaterThan(0);
    expect(payload.rules.shown).toBeGreaterThan(0);
  });

  /**
   * Roadmap 070: the elision is a transport safety net, not a filter — it
   * shrinks arrays and, at the last resort, deletes whole keys by name. The
   * reduction that answers the question has to happen at CONSTRUCTION, which
   * is what `keys` does: the same run, the same tool, asked precisely, comes
   * back whole.
   */
  test("a keys-projected answer comes back un-elided", async () => {
    const runId = await runConfig(RECOMMENDED);
    const text = await callText("get_final_config", {
      runId,
      keys: ["labels", "dependencyDashboard", "minimumReleaseAge"],
    });
    const payload = JSON.parse(text) as {
      truncated?: boolean;
      omittedKeys?: string[];
      finalConfig: { labels: string[] };
      configView: { withheld?: { key: string }[] };
    };
    // The test above asked the SAME run for the same document unprojected and
    // got it truncated, with `packageRules` cut in place.
    expect(payload.truncated).toBeUndefined();
    expect(payload.omittedKeys).toBeUndefined();
    expect(payload.finalConfig.labels).toEqual(["deps"]);
    expect(text.length).toBeLessThan(1_000);
  });
});

const errorFor = async (name: string, args: Record<string, unknown>): Promise<string> => {
  const result = (await client.callTool({ name, arguments: args })) as ToolText;
  expect(result.isError, JSON.stringify(args)).toBe(true);
  return result.content[0]?.text ?? "";
};

describe("strict input schemas", () => {
  test("a typo'd dependency field is named, not silently dropped", async () => {
    const runId = await runConfig(GROUPED);
    await expect(
      call("simulate", { runId, dep: { depname: "react", currentValue: "17.0.0" } }),
    ).rejects.toThrow(/depname/);
  });

  test("a typo'd tool parameter is named too", async () => {
    const runId = await runConfig(CONFIG);
    await expect(call("get_preset_tree", { runId, dept: 3 })).rejects.toThrow(/dept/);
  });

  test("the advertised schemas forbid unknown keys", async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
    }
  });

  /**
   * The dependency schema is the single biggest thing in `tools/list`, and
   * `compare_simulations` used to carry two verbatim copies of it. One shared
   * zod instance carrying `.meta({ id })` makes the SDK's conversion emit one
   * `$defs` entry and two `$ref`s — a size win only as long as the def itself
   * stays strict, which is what the last assertion is for.
   */
  test("the repeated dependency schema is one $defs entry, still strict", async () => {
    const { tools } = await client.listTools();
    const schema = tools.find((t) => t.name === "compare_simulations")?.inputSchema as
      | {
          properties?: Record<string, { $ref?: string }>;
          $defs?: Record<string, { additionalProperties?: boolean }>;
        }
      | undefined;
    const ref = schema?.properties?.dep?.$ref;
    expect(ref).toBe("#/$defs/dependency");
    expect(schema?.properties?.depB?.$ref).toBe(ref);
    expect(schema?.$defs?.dependency?.additionalProperties).toBe(false);
  });

  /**
   * Roadmap 068, from the persona study: two sessions burned actions on an
   * "Invalid input, Invalid input" rejection that named no field. This pins
   * what the SDK actually reports for the shapes those sessions produced —
   * the zod issue PATH, joined and prefixed — so a schema change that loses
   * the field name is a failing test rather than a lost session. The commonest
   * mistake by far is the first one: `content` is the file's TEXT.
   *
   * This pins the SCHEMA side only: in-process, zod's English locale is
   * installed by its own module-level side effect, so these messages are free
   * here and stay green even when the shipped artifact says `Invalid input`
   * and nothing else. The LOCALE side — that the published bundle still has
   * one — is `test/bundle/mcp-messages.test.ts`, and only that regime can
   * fail for it. Do not read a green run here as proof users see these
   * strings.
   */
  test("a rejected argument names the field, and its type", async () => {
    expect(
      await errorFor("run_config", { content: { extends: ["config:recommended"] } }),
    ).toContain("content: Invalid input: expected string, received object");
    expect(await errorFor("run_config", { fileName: "renovate.json" })).toContain(
      "content: Invalid input: expected string, received undefined",
    );
    expect(await errorFor("simulate", { runId: "run-1", dep: { depName: 5 } })).toContain(
      "dep.depName: Invalid input: expected string, received number",
    );
    expect(await errorFor("simulate", { runId: "run-1", dep: {}, verdict: "sometimes" })).toContain(
      'verdict: Invalid option: expected one of "notable"',
    );
    expect(await errorFor("simulate", { runId: "run-1", dep: {}, source: "bogus" })).toContain(
      'source: Invalid option: expected one of "all"',
    );
  });

  test("the content parameter says it wants the file's text", async () => {
    const { tools } = await client.listTools();
    const runConfigTool = tools.find((t) => t.name === "run_config");
    const content = (
      runConfigTool?.inputSchema.properties as { content?: { description?: string } } | undefined
    )?.content;
    expect(content?.description).toContain("JSON *string*");
    expect(content?.description).toContain("not the parsed object");
  });
});

describe("simulate and compare", () => {
  test("updateType is derived, and the verdict carries clause evidence", async () => {
    const runId = await runConfig(GROUPED);
    const sim = (await call("simulate", {
      runId,
      dep: {
        depName: "react",
        packageName: "react",
        currentValue: "17.0.0",
        newValue: "18.0.0",
      },
    })) as {
      dep: { updateType: string };
      rules: { verdict: string; clauses: { key: string; state: string }[] }[];
    };
    expect(sim.dep.updateType).toBe("major");
    expect(sim.rules[0]?.verdict).toBe("matched");
    expect(sim.rules[0]?.clauses[0]).toMatchObject({ key: "matchPackageNames" });
  });

  /**
   * H1 (roadmap 068, 6 of 9 persona sessions). The whole `SimulationResult`
   * for `config:recommended` + a react update is 1.36 MB, of which
   * `mergeSteps` is 797 kB and `rawFinalConfig` 199 kB — and the elision spent
   * the budget on them, answering with 2 of 713 rules and no merge trace
   * anyway. The default answer is now the question that was asked.
   */
  test("the merge trace is opt-in, so the verdict is what comes back", async () => {
    const runId = await runConfig(RECOMMENDED);
    const dep = { depName: "react", packageName: "react", currentValue: "17", newValue: "18" };
    const text = await callText("simulate", { runId, dep });
    const parsed = JSON.parse(text) as {
      truncated?: boolean;
      omittedKeys?: string[];
      notes: string[];
      finalDependencyConfig: Record<string, unknown>;
      configView: { scope: string; keys: number; droppedGlobalOnly?: number };
      flattened: unknown;
      missingInputs: { rules: number; groups: unknown[] };
      ruleFilter: { verdict: string; total: number; shown: number; hidden: number };
      rules: { truncated: boolean; shown: number; omitted: number } | unknown[];
    };
    expect(parsed).not.toHaveProperty("mergeSteps");
    expect(parsed).not.toHaveProperty("rawFinalConfig");
    // The omission is stated, with the parameter that undoes it.
    expect(parsed.notes.join(" ")).toContain('detail: "full"');
    // Roadmap 073, invariant 1: the DEFAULT answer comes back whole. Nothing
    // was elided, nothing dropped by name — the narrowing happened at
    // construction, where it can be described, instead of in the transport.
    expect(parsed.truncated).toBeUndefined();
    expect(parsed.omittedKeys).toBeUndefined();
    expect(parsed.flattened).toBeDefined();
    expect(Object.keys(parsed.finalDependencyConfig).length).toBeGreaterThan(10);
    /**
     * Roadmap 070: this document is "what applyPackageRules produced for ONE
     * dependency", so the globalOnly class — 110 options a matcher cannot
     * read and a rule cannot write — is provably inert in it and goes by
     * default. The answer states which view produced it.
     */
    expect(parsed.configView).toMatchObject({
      scope: "package-rules",
      droppedGlobalOnly: 113,
    });
    expect(parsed.finalDependencyConfig).not.toHaveProperty("onboardingConfig");
    expect(parsed.finalDependencyConfig).not.toHaveProperty("dryRun");
    expect(parsed.configView.keys).toBe(Object.keys(parsed.finalDependencyConfig).length);
    // The aggregate outlives every view of the rows it counts.
    expect(parsed.missingInputs).toBeDefined();
    expect(parsed.missingInputs.rules).toBeGreaterThan(0);
    // The rule list is the handful that acted, out of ~714 — stated, with the
    // parameter that returns the rest.
    const rules = parsed.rules as unknown[];
    expect(Array.isArray(rules)).toBe(true);
    expect(rules.length).toBeLessThan(20);
    expect(parsed.ruleFilter).toMatchObject({ verdict: "notable", shown: rules.length });
    expect(parsed.ruleFilter.total).toBeGreaterThan(700);
    expect(parsed.ruleFilter.hidden).toBe(parsed.ruleFilter.total - rules.length);
    expect(parsed.notes.join(" ")).toContain('`verdict: "all"` returns every row');
    // …and the whole answer sits well inside the budget it used to blow by 5×.
    // What is left is mostly `finalDependencyConfig` — 289 effective options,
    // which `keys` narrows and the test below measures.
    expect(text.length).toBeLessThan(RESULT_BUDGET_BYTES / 2);
  });

  /**
   * The other half of the flip: asking for every row is exactly what the
   * transport cannot deliver whole, which is why it is not the default any
   * more. Same run, same question, `verdict: "all"` — and the elision that
   * used to happen unasked now happens where the caller asked for it.
   */
  test('verdict: "all" is the way back, and pays the transport for it', async () => {
    const runId = await runConfig(RECOMMENDED);
    const dep = { depName: "react", packageName: "react", currentValue: "17", newValue: "18" };
    const parsed = JSON.parse(await callText("simulate", { runId, dep, verdict: "all" })) as {
      truncated?: boolean;
      ruleFilter: { verdict: string; hidden: number; total: number };
      rules: { truncated: boolean; shown: number; omitted: number };
    };
    expect(parsed.ruleFilter).toMatchObject({ verdict: "all", hidden: 0 });
    expect(parsed.truncated).toBe(true);
    // The elided array is the rule list, and it says so in place.
    expect(parsed.rules.truncated).toBe(true);
    expect(parsed.rules.shown + parsed.rules.omitted).toBeGreaterThan(700);
  });

  /**
   * And the other half of the argument for the default: `full` asks for the
   * merge trace, and a merge step is a whole config snapshot — even this
   * three-line config's is far over the budget, so the answer comes back with
   * the trace elided or dropped BY NAME. That is the honest outcome of asking
   * for it; it is not the shape to spend a call on by accident.
   */
  test('detail: "full" asks for the merge trace, and pays for it', async () => {
    const runId = await runConfig(RECOMMENDED);
    const dep = { depName: "react", packageName: "react" };
    const full = (await call("simulate", { runId, dep, detail: "full" })) as {
      truncated?: boolean;
      mergeSteps?: unknown;
      notes?: string[];
    };
    expect(full.notes?.join(" ") ?? "").not.toContain('detail: "full"');
    expect(full.truncated).toBe(true);
    expect(full.mergeSteps).toBeDefined();
    // The default answer for the same question leaves it out and fits.
    const verdict = (await call("simulate", { runId, dep })) as { truncated?: boolean };
    expect(verdict.truncated).toBeUndefined();
  });

  /**
   * Roadmap 048. The outcome was derivable from the payload and stated
   * nowhere in it; the web app had been rendering it as one sentence since
   * roadmap 012. It is now the FIRST key of both detail levels — `full` is
   * what a caller reaches for when the projection got in the way, so it must
   * not be the level that loses the answer.
   */
  test("the outcome is one sentence, at every detail level", async () => {
    const runId = await runConfig(AUTOMERGE_MINOR);
    const dep = { depName: "react", currentValue: "17.0.0", newValue: "17.1.0" };
    const sim = (await call("simulate", { runId, dep })) as {
      verdict: { text: string; changedKeys: string[] };
      flattened: {
        appliedBlock: { key: string; authored: boolean; changed: string[] } | null;
        consumedBlocks: unknown[];
        note: string;
      };
    };
    expect(sim.verdict.text).toBe(
      'This minor update WOULD automerge, get labels [deps], and be grouped as "react monorepo".',
    );
    expect(sim.verdict.changedKeys).toContain("automerge");
    expect(sim.flattened.appliedBlock).toMatchObject({ key: "minor", authored: true });
    expect(sim.flattened.note).toBe("the `minor` block merged up and set: `automerge`");

    const full = (await call("simulate", { runId, dep, detail: "full" })) as {
      verdict: { text: string };
    };
    expect(full.verdict.text).toBe(sim.verdict.text);
  });

  /**
   * The whole point of putting the answer in a small key: the elider drops the
   * LARGEST top-level keys first, so a ~200-byte sentence outlives the 713-row
   * rule list it is a summary of.
   */
  test("the sentence survives the elision that takes the rules", async () => {
    const runId = await runConfig(RECOMMENDED);
    const dep = { depName: "react", packageName: "react", currentValue: "17", newValue: "18" };
    // At `verdict: "all"` — the view that still cannot fit, which is the whole
    // reason it is no longer the default (roadmap 073).
    const parsed = JSON.parse(await callText("simulate", { runId, dep, verdict: "all" })) as {
      verdict: { text: string };
      flattened: { note: string };
      rules: { shown: number; omitted: number } | unknown[];
    };
    expect(parsed.verdict.text).toContain("This major update");
    expect(parsed.flattened.note).toBeDefined();
    const rules = parsed.rules as { shown: number; omitted: number };
    expect(rules.omitted).toBeGreaterThan(0);
  });

  /** An agent cannot read a field it was never told the shape of: `flattened`
   *  was named once, unexplained, and read as "nothing happened" whenever a
   *  block contributed nothing. */
  test("the tool description explains the flattening fields it answers with", async () => {
    const { tools } = await client.listTools();
    const description = tools.find((t) => t.name === "simulate")?.description ?? "";
    expect(description).toContain("`verdict.text`");
    expect(description).toContain("`appliedBlock`");
    expect(description).toContain("`authoredBlocks`");
    expect(description).toContain("`consumedBlocks`");
    expect(client.getInstructions() ?? "").toContain("`verdict.text`");
  });

  /**
   * Roadmap 070. The `keys` axis composes with the others and only ever
   * narrows: what it names, of what `configScope` left, and a REASON for
   * everything it did not answer with.
   */
  test("keys narrows the per-dependency config, and names what it withheld", async () => {
    const runId = await runConfig(RECOMMENDED);
    const dep = { depName: "react", packageName: "react", currentValue: "17", newValue: "18" };
    const text = await callText("simulate", {
      runId,
      dep,
      keys: ["labels", "automerge", "onboardingConfig"],
    });
    const parsed = JSON.parse(text) as {
      truncated?: boolean;
      finalDependencyConfig: Record<string, unknown>;
      configView: { withheld?: { key: string; reason: string }[] };
      rules: unknown;
    };
    expect(Object.keys(parsed.finalDependencyConfig).toSorted()).toEqual(["automerge", "labels"]);
    // A globalOnly name is not resurrected — it is explained. `absent` and
    // `global-only` are different answers, and a silently empty result is
    // indistinguishable from a bug.
    expect(parsed.configView.withheld).toEqual([
      { key: "onboardingConfig", reason: "global-only" },
    ]);
    // …and `keys` never touches the rule list.
    expect(parsed.rules).toBeDefined();
  });

  test("configScope full is the way back to the whole document", async () => {
    const runId = await runConfig(GROUPED);
    const dep = { depName: "react", packageName: "react" };
    const scoped = (await call("simulate", { runId, dep, configScope: "full" })) as {
      finalDependencyConfig: Record<string, unknown>;
      configView: { scope: string; droppedGlobalOnly?: number };
    };
    expect(scoped.configView).toEqual({
      scope: "full",
      keys: Object.keys(scoped.finalDependencyConfig).length,
    });
    expect(scoped.finalDependencyConfig).toHaveProperty("onboardingConfig");
  });

  test("verdict/source scope the rule list and say what they hid", async () => {
    const runId = await runConfig(MIXED_RULES);
    const dep = { depName: "react", packageName: "react" };
    const all = (await call("simulate", { runId, dep, verdict: "all" })) as {
      rules: unknown[];
      ruleFilter: { verdict: string; hidden: number };
    };
    const scoped = (await call("simulate", { runId, dep, verdict: "no-match" })) as {
      rules: { verdict: string }[];
      ruleFilter: { verdict: string; total: number; shown: number; hidden: number };
    };
    // Roadmap 073: `ruleFilter` is on EVERY answer, so "nothing was withheld"
    // is a fact in the payload rather than the absence of one.
    expect(all.ruleFilter).toMatchObject({ verdict: "all", hidden: 0 });
    expect(all.rules.length).toBeGreaterThan(0);
    expect(scoped.rules.every((rule) => rule.verdict === "no-match")).toBe(true);
    expect(scoped.ruleFilter.total).toBe(all.rules.length);
    expect(scoped.ruleFilter.shown).toBe(scoped.rules.length);
    expect(scoped.ruleFilter.hidden).toBe(all.rules.length - scoped.rules.length);
    expect(scoped.ruleFilter.hidden).toBeGreaterThan(0);
  });

  /**
   * The agent-shaped version of the bug: `verdict: "matched"` is the natural
   * ask, and it hides every rule that lost to an unset `dep` field — which
   * report a plain `no-match`. The summary is a sibling of the rule array, so
   * no filter can take it away, and it names the parameter that lists them.
   */
  test('verdict: "matched" still reports the rules an unset field cost', async () => {
    const runId = await runConfig(MIXED_RULES);
    const dep = { depName: "react" };
    const scoped = (await call("simulate", { runId, dep, verdict: "matched" })) as {
      rules: unknown[];
      missingInputs: { rules: number; groups: { fieldList: string; selectors: string[] }[] };
      notes: string[];
    };
    expect(scoped.rules).toHaveLength(1);
    expect(scoped.missingInputs.rules).toBe(2);
    expect(scoped.missingInputs.groups.map((group) => group.fieldList)).toEqual([
      "depType or depTypes",
      "sourceUrl",
    ]);
    expect(scoped.notes.join(" ")).toContain('`verdict: "no-input"` lists them.');
    expect(scoped.notes.join(" ")).not.toContain("--verdict");
    // …and it is there without asking, too.
    const unfiltered = (await call("simulate", { runId, dep })) as {
      missingInputs: { rules: number };
    };
    expect(unfiltered.missingInputs.rules).toBe(2);
  });

  test("two runs, one dependency: the edit oracle", async () => {
    const before = await runConfig(CONFIG);
    const after = await runConfig(GROUPED);
    const dep = { depName: "react", packageName: "react" };
    const comparison = (await call("compare_simulations", {
      runId: before,
      runIdB: after,
      dep,
    })) as { verdict: string; summary: string; startedMatching: { label: string }[] };
    expect(comparison.verdict).toBe("differs");
    expect(comparison.startedMatching[0]?.label).toBe("matchPackageNames");
    // Roadmap 068 (4 of 9 persona sessions): the net effect, before anyone has
    // to assemble it out of six arrays.
    expect(comparison.summary).toContain("differs: ");
    expect(comparison.summary).toContain("groupName");
  });

  /** Two runs AND two dependencies is neither axis alone. The guess used to
   *  collapse to `config` (the ternary's first and last arms were identical),
   *  which is exactly the wrong-guess class `simulate-compare` documents —
   *  the mode is derived by the same `comparisonMode` the CLI uses now. */
  test("two runs and two dependencies report mode `unspecified`", async () => {
    const before = await runConfig(CONFIG);
    const after = await runConfig(GROUPED);
    const comparison = (await call("compare_simulations", {
      runId: before,
      runIdB: after,
      dep: { depName: "react", packageName: "react" },
      depB: { depName: "vue", packageName: "vue" },
    })) as { mode: string };
    expect(comparison.mode).toBe("unspecified");
  });

  /** Replay-03 (2 sessions): the delta only lists keys that DIFFER, and
   *  `absent` for an unchanged key read as "not in the config" about an option
   *  both configs hold. */
  test("a requested key identical on both sides is withheld as `identical`, not `absent`", async () => {
    const before = await runConfig(CONFIG);
    const after = await runConfig(GROUPED);
    const comparison = (await call("compare_simulations", {
      runId: before,
      runIdB: after,
      dep: { depName: "react", packageName: "react" },
      keys: ["groupName", "labels", "notAnOption"],
    })) as {
      configDelta: { key: string }[];
      configView: { withheld?: { key: string; reason: string }[] };
    };
    expect(comparison.configDelta.map((d) => d.key)).toContain("groupName");
    expect(comparison.configView.withheld).toEqual([
      { key: "labels", reason: "identical" },
      { key: "notAnOption", reason: "absent" },
    ]);
  });

  test("the same run twice changes nothing", async () => {
    const runId = await runConfig(GROUPED);
    const comparison = (await call("compare_simulations", {
      runId,
      dep: { depName: "react", packageName: "react" },
    })) as { verdict: string; summary: string; mode: string };
    expect(comparison.verdict).toBe("identical");
    expect(comparison.summary).toBe(
      "identical: the same rules matched and the same effective config results",
    );
    // One run, one dependency: the caller varied the config (of which there is
    // one), never the dependency — the engine cannot see which and is told.
    expect(comparison.mode).toBe("config");
  });

  /** `identical:` over two sides that both went blind on the same rule is not
   *  an answer about the edit — so each side reports its own input gap. */
  test("each side reports the rules its dependency could not decide", async () => {
    const runId = await runConfig(MIXED_RULES);
    const comparison = (await call("compare_simulations", {
      runId,
      dep: { depName: "react" },
    })) as {
      a: { missingInputs: { rules: number; groups: { fieldList: string }[] } };
      b: { missingInputs: { rules: number } };
      notes: string[];
      verdict: string;
    };
    expect(comparison.verdict).toBe("identical");
    expect(comparison.a.missingInputs.rules).toBe(2);
    expect(comparison.b.missingInputs.rules).toBe(2);
    expect(comparison.a.missingInputs.groups.map((group) => group.fieldList)).toEqual([
      "depType or depTypes",
      "sourceUrl",
    ]);
    const notes = comparison.notes.join(" ");
    expect(notes).toContain("A — 2 of 4 rules could not match");
    expect(notes).toContain("B — 2 of 4 rules could not match");
    expect(notes).toContain('`verdict: "no-input"` lists them.');
  });
});

describe("rendered titles", () => {
  test("simulate and simulate_group return them", async () => {
    const runId = await runConfig(
      '{"semanticCommits":"disabled","packageRules":[{"matchPackageNames":["a","b"],"groupName":"UI"}]}',
    );
    const dep = { depName: "a", currentValue: "1.0.0", newValue: "1.1.0" };
    const other = { ...dep, depName: "b", newValue: "1.2.0" };
    expect(await call("simulate", { runId, dep })).toMatchObject({
      rendered: { titles: [{ prTitle: "Update dependency a to v1.1.0" }], missing: [] },
    });
    expect(await call("simulate_group", { runId, deps: [dep, other] })).toMatchObject({
      groups: [{ rendered: { titles: [{ prTitle: "Update UI" }] } }],
    });
  });
});

describe("check_versions", () => {
  test("names the filter that dropped a version and the value of the one that is left", async () => {
    const runId = await runConfig('{"packageRules":[{"allowedVersions":"<2"}]}');
    const dep = { depName: "a", manager: "npm", datasource: "npm", currentValue: "1.0.0" };
    const answer = await call("check_versions", { runId, dep, candidates: ["1.1.0", "2.0.0"] });
    expect(answer).toMatchObject({
      dep,
      versioning: "npm",
      candidates: [
        { version: "1.1.0", outcome: "update", updateType: "minor", newValue: "1.1.0" },
        { version: "2.0.0", outcome: "dropped", droppedBy: "allowedVersions" },
      ],
    });
    await expect(call("check_versions", { runId, dep, candidates: [] })).rejects.toThrow(
      /candidates/,
    );
  });
});

/**
 * Roadmap 074: the batch-level question `simulate` cannot answer one
 * dependency at a time — both replay-03 entry sessions on the 44529 scenario
 * could only hedge "would this group actually reach its minimumGroupSize".
 */
describe("simulate_group", () => {
  const MINIMUM_GROUP = JSON.stringify({
    labels: ["deps"],
    packageRules: [
      {
        matchPackageNames: ["react", "react-dom"],
        groupName: "react monorepo",
        minimumGroupSize: 3,
      },
    ],
  });

  test("tallies the groups and answers the minimumGroupSize gate", async () => {
    const runId = await runConfig(MINIMUM_GROUP);
    const tally = (await call("simulate_group", {
      runId,
      deps: [
        { depName: "react", packageName: "react", updateType: "minor" },
        { depName: "react-dom", packageName: "react-dom", updateType: "minor" },
        { depName: "lodash", packageName: "lodash", updateType: "patch" },
      ],
    })) as {
      updates: number;
      groups: {
        groupName: string;
        size: number;
        minimumGroupSize: number;
        wouldForm: boolean;
        verdict: string;
      }[];
      ungrouped: { depName?: string }[];
      notes: string[];
    };
    expect(tally.updates).toBe(3);
    expect(tally.groups[0]).toMatchObject({
      groupName: "react monorepo",
      size: 2,
      minimumGroupSize: 3,
      wouldForm: false,
    });
    expect(tally.groups[0]?.verdict).toContain("would WAIT: 2 updates of the 3");
    expect(tally.ungrouped.map((member) => member.depName)).toEqual(["lodash"]);
    // The scope caveat is part of the answer: this tally is over the supplied
    // deps, never the repository's real pending updates.
    expect(tally.notes.join(" ")).toContain("updates YOU supplied");
  });

  test("runtime notes ride on every simulate answer that sets the option", async () => {
    const runId = await runConfig(MINIMUM_GROUP);
    const plain = await runConfig(CONFIG);
    const dep = { depName: "react", packageName: "react", updateType: "minor" };
    const noted = { runtimeNotes: { minimumGroupSize: expect.any(String) as unknown } };

    expect(await call("simulate", { runId, dep })).toMatchObject(noted);
    expect(await call("compare_simulations", { runId: plain, runIdB: runId, dep })).toMatchObject(
      noted,
    );
    expect(await call("simulate_group", { runId, deps: [dep, dep] })).toMatchObject(noted);
    expect(await call("simulate", { runId: plain, dep })).not.toHaveProperty("runtimeNotes");
  });

  test("a datasource that does not exist is named by run_config and simulate", async () => {
    const content = '{"packageRules":[{"matchDatasources":["git-tag"],"labels":["x"]}]}';
    const summary = (await call("run_config", { content })) as { runId: string };
    const noted = { notes: [expect.stringContaining("Closest: git-tags") as unknown] };
    expect(summary).toMatchObject(noted);
    const dep = { depName: "x", packageName: "x", datasource: "git-tag" };
    const simulated = await call("simulate", { runId: summary.runId, dep });
    expect(JSON.stringify(simulated)).toContain("Closest: git-tags");
  });

  test("run_config warns about a command allowedCommands never matches", async () => {
    const summary = await call("run_config", {
      content: '{"postUpgradeTasks":{"commands":["echo hi"]}}',
      globalConfig: { allowedCommands: ["/^echo hi$/"] },
    });
    expect(summary).toMatchObject({
      notes: [expect.stringContaining("Remove the slashes") as unknown],
    });
  });

  test("one dep is refused by the schema — simulate is that question", async () => {
    const runId = await runConfig(MINIMUM_GROUP);
    await expect(call("simulate_group", { runId, deps: [{ depName: "react" }] })).rejects.toThrow(
      /deps/,
    );
  });
});

/**
 * Roadmap 071. Every tool that quotes a rule INDEX has to say which array the
 * index is in: `simulate` and `get_provenance` cite the merged array,
 * Renovate's validator cites the config as written, and for a config with a
 * preset ahead of its own rules those are different numbers for the same rule.
 * Two personas reported the wrong rule because nothing said so.
 */
describe("rule indexes are cross-linked", () => {
  interface SimRules {
    ruleSources: { layer: string; kind: string; from: number; to: number; count: number }[];
    notes: string[];
    rules: { index: number; verdict: string; origin?: { layer: string; sourceIndex: number } }[];
  }

  test("simulate carries the legend, and the layer inline on matched rows only", async () => {
    const runId = await runConfig(MIXED_RULES);
    const sim = (await call("simulate", {
      runId,
      dep: { depName: "react", packageName: "react" },
      // The origin-per-row rule is about a LIST, so it is asserted on the whole
      // one; `rule: N` is the single-row case, below.
      verdict: "all",
    })) as SimRules;
    // The legend covers every rule index, contiguously.
    expect(sim.ruleSources.map((s) => [s.layer, s.from, s.to])).toEqual([
      ["preset :disablePeerDependencies", 0, 0],
      ["repo", 1, 3],
    ]);
    expect(sim.notes.join(" ")).toContain("index - from");

    const matched = sim.rules.filter((rule) => rule.verdict === "matched");
    expect(matched.length).toBeGreaterThan(0);
    for (const rule of matched) {
      expect(rule.origin).toBeDefined();
    }
    // Not on the other ~700: the legend covers them, and annotating every row
    // costs 15 % of a payload the rule list already dominates.
    for (const rule of sim.rules.filter((r) => r.verdict !== "matched")) {
      expect(rule.origin).toBeUndefined();
    }
    // The one that matched is the reader's own first rule.
    expect(matched[0]?.origin).toEqual({ layer: "repo", sourceIndex: 0 });
  });

  test("a scoped rule list keeps the origin the unscoped one had", async () => {
    const runId = await runConfig(MIXED_RULES);
    const sim = (await call("simulate", {
      runId,
      dep: { depName: "react", packageName: "react" },
      verdict: "matched",
    })) as SimRules;
    expect(sim.rules[0]?.origin).toEqual({ layer: "repo", sourceIndex: 0 });
    expect(sim.ruleSources).toHaveLength(2);
  });

  test("run_config links a validator message to the merged rule it names", async () => {
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: BAD_SECOND_RULE,
    })) as {
      errors: {
        message: string;
        rule?: { repoIndex: number; mergedIndex: number; note: string };
      }[];
    };
    const error = summary.errors.find((e) => e.message.includes("packageRules[1]"));
    // The preset ahead of it contributes merged rule 0, so the reader's
    // `packageRules[1]` is merged rule 2 — the index simulate would report.
    expect(error?.rule).toMatchObject({ repoIndex: 1, mergedIndex: 2 });
    expect(error?.rule?.note).toContain("merged rule `packageRules[2]`");
  });

  test("a config with no presets still links — 0 to 0 is an answer, not a guess", async () => {
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: JSON.stringify({
        packageRules: [{ matchPackageNames: ["*", "lodash"], groupName: "everything" }],
      }),
    })) as { errors: { rule?: { repoIndex: number; mergedIndex: number } }[] };
    expect(summary.errors[0]?.rule).toMatchObject({ repoIndex: 0, mergedIndex: 0 });
  });

  test("explain_message carries the same link, by position", async () => {
    const runId = await runConfig(BAD_SECOND_RULE);
    const explained = (await call("explain_message", { runId, errorIndex: 0 })) as {
      rule?: { repoIndex: number; mergedIndex: number };
    };
    expect(explained.rule).toMatchObject({ repoIndex: 1, mergedIndex: 2 });
  });

  test("a run that cannot be attributed carries no link at all", async () => {
    // The preset never resolves, so no layer's rule count is known — and a
    // wrong cross-link is worse than none.
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: JSON.stringify({
        extends: [":thisPresetDoesNotExist"],
        packageRules: [{ matchPackageNames: ["*", "lodash"], groupName: "everything" }],
      }),
    })) as { errors: { message: string; rule?: unknown }[] };
    const error = summary.errors.find((e) => e.message.includes("packageRules[0]"));
    expect(error).toBeDefined();
    expect(error?.rule).toBeUndefined();
  });
});

describe("search_renovate_source", () => {
  test("a failed download is explained, and tried again on the next call", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const search = () => call("search_renovate_source", { pattern: "x" });
      await expect(search()).rejects.toThrow("source is not available");
      await expect(search()).rejects.toThrow("source is not available");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("explain_message and get_option_docs", () => {
  test("a validator message is explained against the run it came from", async () => {
    const runId = await runConfig('{"labels":5}');
    const explained = (await call("explain_message", {
      runId,
      topic: "Configuration Error",
      message: "Configuration option `labels` should be a list (Array)",
    })) as { docsUrl?: string; message: string; severity: string };
    expect(explained.docsUrl).toContain("docs.renovatebot.com");
    expect(explained.severity).toBe("error");
  });

  test("a warning explained through the tool comes back a warning", async () => {
    // A globalOnly option in a repo config is a warning, not an error.
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: '{"dryRun":"full"}',
    })) as { runId: string; warnings: { topic: string; message: string }[] };
    const runId = summary.runId;
    const warning = summary.warnings[0];
    expect(warning).toBeDefined();
    const explained = (await call("explain_message", {
      runId,
      topic: warning?.topic,
      message: warning?.message,
    })) as { severity: string };
    expect(explained.severity).toBe("warning");
  });

  /**
   * The severity used to be "error unless the run's warnings hold this exact
   * text" — so every near miss, and every call without a run, came back a
   * confident `error`. The realistic near miss is not a typo: it is the digest,
   * which quotes the first problem shortened and with the trailing period
   * stripped. An agent pasting that back was told the wrong list with no hint
   * that anything had failed to match.
   */
  test("a message the run does not hold gets severity null, not a guess", async () => {
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: '{"labels":5}',
    })) as { runId: string; errors: { message: string }[] };
    const full = summary.errors[0]?.message ?? "";
    const nearMiss = `${full.slice(0, Math.floor(full.length / 2))}…`;
    const explained = (await call("explain_message", {
      runId: summary.runId,
      message: nearMiss,
    })) as { severity: string | null; severityNote?: string };
    expect(explained.severity).toBeNull();
    expect(explained.severityNote).toContain("errors");
  });

  test("without a runId nothing decides the severity either", async () => {
    const explained = (await call("explain_message", {
      message: "Configuration option `labels` should be a list (Array)",
    })) as { severity: string | null; severityNote?: string };
    expect(explained.severity).toBeNull();
    expect(explained.severityNote).toMatch(/nothing decided/);
  });

  /**
   * Renovate files WARNINGS under the topic "Configuration Error" too, so an
   * agent that reasons the topic out from the severity it observed gets an
   * exact-match miss. The text alone is the retry tier.
   */
  test("a wrong topic falls back to the text and still finds the warning", async () => {
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: '{"dryRun":"full"}',
    })) as { runId: string; warnings: { topic: string; message: string }[] };
    expect(summary.warnings[0]?.topic).toBe("Configuration Error");
    const explained = (await call("explain_message", {
      runId: summary.runId,
      topic: "Configuration Warning",
      message: summary.warnings[0]?.message,
    })) as { severity: string | null };
    expect(explained.severity).toBe("warning");
  });

  test("run_config numbers every message, and points at the parameter that takes it", async () => {
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: '{"labels":5,"dryRun":"full"}',
    })) as {
      errors: { index: number }[];
      warnings: { index: number }[];
      messagesNote?: string;
    };
    expect(summary.errors[0]?.index).toBe(0);
    expect(summary.warnings[0]?.index).toBe(0);
    expect(summary.messagesNote).toContain("errorIndex");
  });

  test("a clean run carries no messagesNote", async () => {
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: CONFIG,
    })) as Record<string, unknown>;
    expect(summary).not.toHaveProperty("messagesNote");
  });

  test("a message addressed by index needs no text at all", async () => {
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: '{"labels":5,"dryRun":"full"}',
    })) as { runId: string; errors: { message: string }[] };
    const explained = (await call("explain_message", {
      runId: summary.runId,
      errorIndex: 0,
    })) as { severity: string; message: string };
    expect(explained.severity).toBe("error");
    expect(explained.message).toBe(summary.errors[0]?.message);
  });

  test("an indexed warning reaches the fix path", async () => {
    const runId = await runConfig('{"dryRun":"full"}');
    const explained = (await call("explain_message", { runId, warningIndex: 0 })) as {
      severity: string;
      translationKnown: boolean;
      fix?: { summary: string };
    };
    expect(explained.severity).toBe("warning");
    expect(explained.translationKnown).toBe(true);
    expect(explained.fix?.summary).toBeTruthy();
  });

  test("an index that names nothing, or names it twice, is rejected with the reason", async () => {
    const runId = await runConfig('{"labels":5}');
    await expect(call("explain_message", { runId, errorIndex: 4 })).rejects.toThrow(/has 1 errors/);
    await expect(call("explain_message", { errorIndex: 0 })).rejects.toThrow(/runId/);
    await expect(
      call("explain_message", { runId, errorIndex: 0, message: "anything" }),
    ).rejects.toThrow(/exactly once/);
    await expect(call("explain_message", { runId })).rejects.toThrow(/exactly once/);
    await expect(
      call("explain_message", { runId, errorIndex: 0, topic: "Configuration Error" }),
    ).rejects.toThrow(/carries the run's own topic/);
  });

  test("a runtime log line is explained as one, an unknown line as neither", async () => {
    const known = await call("explain_message", {
      message: "External host error causing abort - skipping",
    });
    expect(known).toMatchObject({ topic: "Runtime log", configCanFix: "sometimes" });
    const unknown = await call("explain_message", { message: "Something nobody wrote" });
    expect(unknown).toMatchObject({ topic: null, translationKnown: false });
  });

  test("option docs are for the pinned Renovate, and misses point at search", async () => {
    const doc = (await call("get_option_docs", { name: "packageRules" })) as {
      name: string;
      renovateVersion: string;
      optionsSourceUrl: string;
      isContainer: boolean;
      childOptions: string[];
      placement: { kind: string };
    };
    expect(doc.name).toBe("packageRules");
    expect(doc.renovateVersion).toMatch(/^\d+\./);
    expect(doc.optionsSourceUrl).toContain(`renovate/v/${doc.renovateVersion}`);
    // Carried by the doc itself (roadmap 072) — the call site no longer
    // derives it, so the CLI and MCP cannot disagree about it.
    expect(doc.isContainer).toBe(true);
    expect(doc.childOptions).toContain("matchPackageNames");
    // upstream scopes it (repo, packageRule, manager, …), so it is restricted
    expect(doc.placement.kind).toBe("restricted");
    await expect(call("get_option_docs", { name: "nopeNotAnOption" })).rejects.toThrow(/search/);
  });

  test("an option with no upstream parents says so instead of staying silent", async () => {
    const doc = (await call("get_option_docs", { name: "description" })) as {
      placement: { kind: string };
      isContainer?: boolean;
    };
    expect(doc.placement.kind).toBe("unrestricted");
    expect(doc.isContainer).toBeUndefined();
  });

  /** `enabled` declares 129 parents and `managerFilePatterns` 117 — the two
   *  payloads most able to blow the result budget. */
  test("the 100+-parent options stay inside the result budget", async () => {
    for (const name of ["enabled", "managerFilePatterns"]) {
      const text = await callText("get_option_docs", { name });
      const doc = JSON.parse(text) as {
        placement: { kind: string; parents: string[]; topLevel: boolean };
        truncated?: boolean;
      };
      expect(doc.placement.kind, name).toBe("restricted");
      expect(doc.placement.parents, name).toContain("(every manager block)");
      expect(doc.truncated, name).toBeUndefined();
      expect(text.length, name).toBeLessThan(50_000);
    }
  });
});

describe("extract_deps", () => {
  const PACKAGE_JSON = JSON.stringify({
    dependencies: { react: "17.0.0" },
    devDependencies: { vitest: "1.0.0" },
  });

  test("extracts a manifest from filename plus contents, no runId involved", async () => {
    const report = (await call("extract_deps", {
      fileName: "package.json",
      content: PACKAGE_JSON,
    })) as {
      renovateVersion: string;
      matchedManagers: string[];
      results: {
        ok: boolean;
        file?: { manager: string; deps: { depName?: string; currentValue?: string }[] };
      }[];
    };
    expect(report.renovateVersion).toMatch(/^\d+\./);
    expect(report.matchedManagers).toContain("npm");
    const [result] = report.results;
    expect(result?.ok).toBe(true);
    expect(result?.file?.manager).toBe("npm");
    expect(result?.file?.deps.map((dep) => dep.depName)).toContain("react");
  });

  test("`manager` forces one — the door for a pattern-less manager", async () => {
    const report = (await call("extract_deps", {
      fileName: "k8s-deployment.yaml",
      content:
        "apiVersion: apps/v1\nkind: Deployment\nspec:\n  template:\n    spec:\n      containers:\n        - name: nginx\n          image: nginx:1.25.0\n",
      manager: "kubernetes",
    })) as {
      requestedManager: string;
      results: { ok: boolean; file?: { manager: string; deps: { depName?: string }[] } }[];
    };
    expect(report.requestedManager).toBe("kubernetes");
    expect(report.results[0]?.ok).toBe(true);
    expect(report.results[0]?.file?.deps.map((dep) => dep.depName)).toContain("nginx");
  });

  test("a filename no manager claims reports the engine's own words, not an error", async () => {
    const report = (await call("extract_deps", {
      fileName: "notes.md",
      content: "# nothing to see",
    })) as { matchedManagers: string[]; results: { ok: boolean; message?: string }[] };
    expect(report.matchedManagers).toEqual([]);
    expect(report.results[0]?.ok).toBe(false);
    expect(report.results[0]?.message).toContain("no manager");
  });

  const BLOCK = {
    customType: "regex",
    managerFilePatterns: ["**/versions.txt"],
    matchStrings: ["(?<depName>\\w+)=(?<currentValue>\\S+)"],
    datasourceTemplate: "docker",
    extractVersionTemplate: "^v(?<version>.*)$",
  };
  const VERSIONS = { fileName: "build/versions.txt", content: "node=20\n" };
  interface Extraction {
    claims: { notRunBecause: string[] }[];
    results: {
      ok: boolean;
      reason?: string;
      customManager?: number | "inline";
      notes?: string[];
      file?: { deps: { depName?: string; dep?: Record<string, unknown> }[] };
    }[];
    notes: string[];
  }

  test("a runId runs that config's own managers, and a row's `dep` feeds simulate", async () => {
    const { runId } = (await call("run_config", {
      content: JSON.stringify({
        customManagers: [BLOCK],
        packageRules: [{ matchManagers: ["custom.regex"], groupName: "versions" }],
      }),
    })) as { runId: string };
    const report = (await call("extract_deps", { ...VERSIONS, runId })) as Extraction;
    expect(report.results).toMatchObject([{ ok: true, customManager: 0 }]);
    const dep = report.results[0]?.file?.deps[0]?.dep;
    const sim = (await call("simulate", { runId, dep })) as { verdict: { text: string } };
    expect(sim.verdict.text).toContain("versions");
  });

  test("`customManager` tries a block no config holds yet", async () => {
    const ok = (await call("extract_deps", {
      ...VERSIONS,
      customManager: BLOCK,
    })) as Extraction;
    expect(ok.results).toMatchObject([{ ok: true, customManager: "inline" }]);

    const elsewhere = (await call("extract_deps", {
      ...VERSIONS,
      fileName: "other.txt",
      customManager: BLOCK,
    })) as Extraction;
    expect(elsewhere.results).toMatchObject([{ ok: false, reason: "not-selected" }]);
    expect(elsewhere.claims).toMatchObject([{ notRunBecause: ["no-pattern-match"] }]);

    const invalid = (await call("extract_deps", {
      ...VERSIONS,
      customManager: { ...BLOCK, datasourceTemplate: undefined },
    })) as Extraction;
    expect(invalid.notes.join()).toContain("Regex Managers must contain datasourceTemplate");
    expect(invalid.results[0]?.notes?.join()).toContain("set no datasource");
  });

  test("a pattern RE2 would refuse is flagged by run_config and extract_deps", async () => {
    const block = { ...BLOCK, matchStrings: ["(?<depName>\\w+)=(?=\\d)(?<currentValue>\\S+)"] };
    const run = (await call("run_config", {
      content: JSON.stringify({ customManagers: [block] }),
    })) as { runId: string; notes: string[] };
    expect(run.notes.join()).toContain("customManagers[0].matchStrings[0] uses lookahead (?=");
    const report = (await call("extract_deps", {
      ...VERSIONS,
      runId: run.runId,
    })) as Extraction;
    expect(report.results[0]?.notes?.join()).toContain("matchStrings[0] uses lookahead (?=");
    // Renovate's own presets hold no such pattern, so none of them may be flagged.
    expect(JSON.stringify(await call("run_config", { content: BEST_PRACTICES }))).not.toContain(
      "RE2",
    );
  });

  test("`manager` and `customManager` together are refused", async () => {
    await expect(
      call("extract_deps", { ...VERSIONS, manager: "npm", customManager: BLOCK }),
    ).rejects.toThrow(/not both/);
  });

  describe("files", () => {
    const POETRY = {
      fileName: "app/pyproject.toml",
      content:
        '[project]\nname = "app"\ndependencies = ["requests==2.31.0"]\n' +
        '[tool.poetry.dependencies]\nflask = "3.0.0"\n',
    };
    interface Sections {
      results: { ok: boolean; manager?: string; supersededBy?: string; notes?: string[] }[];
      notes: string[];
    }
    const supersededBy = ({ results }: Sections) =>
      Object.fromEntries(results.map((r) => [r.manager, r.supersededBy]));

    test("a lock file decides between pep621 and poetry", async () => {
      const without = (await call("extract_deps", POETRY)) as Sections;
      expect(supersededBy(without)).toMatchObject({ pep621: "poetry", poetry: undefined });
      // uv.lock counts in a parent directory too, and its existence is enough.
      const files = [{ fileName: "./uv.lock", content: "" }];
      const locked = (await call("extract_deps", { ...POETRY, files })) as Sections;
      expect(supersededBy(locked)).toMatchObject({ pep621: undefined, poetry: "pep621" });
      expect(locked.notes.join()).not.toContain("uv.lock");
      const forced = (await call("extract_deps", {
        ...POETRY,
        files,
        manager: "poetry",
      })) as Sections;
      expect(forced.results).toMatchObject([{ manager: "poetry", supersededBy: "pep621" }]);
    });

    test("pep621's lock file wins even when pep621 has no rows of its own", async () => {
      const report = (await call("extract_deps", {
        fileName: "pyproject.toml",
        content: '[tool.poetry.dependencies]\nflask = "3.0.0"\n',
        files: [{ fileName: "uv.lock", content: "" }],
      })) as Sections;
      expect(report.results).toMatchObject([
        { manager: "pep621", ok: false, lockFiles: ["uv.lock"] },
        {},
        { manager: "poetry", ok: true, supersededBy: "pep621" },
      ]);
    });

    test("npm keeps a package.json that has an npm lock file besides bun's", async () => {
      const report = (await call("extract_deps", {
        fileName: "package.json",
        content: PACKAGE_JSON,
        files: ["bun.lock", "package-lock.json"].map((fileName) => ({ fileName, content: "{}" })),
      })) as Sections;
      expect(supersededBy(report)).toEqual({ npm: undefined });
      expect(report.results[0]?.notes?.join()).toContain("Because of package-lock.json");
    });

    test("runs managers the browser set lacks, with their lock file", async () => {
      const report = (await call("extract_deps", {
        fileName: "gleam.toml",
        content: 'name = "app"\n[dependencies]\ngleam_stdlib = "~> 0.34"\n',
        files: [
          {
            fileName: "manifest.toml",
            content:
              'packages = [{ name = "gleam_stdlib", version = "0.34.5", requirements = [] }]',
          },
        ],
      })) as { results: { manager: string; file: { deps: { dep: unknown }[] } }[] };
      expect(report.results).toMatchObject([
        { manager: "gleam", file: { deps: [{ dep: { lockedVersion: "0.34.5" } }] } },
      ]);
    });

    test("gives a repository-wide manager the files its patterns match", async () => {
      const release =
        "apiVersion: helm.toolkit.fluxcd.io/v2\nkind: HelmRelease\nmetadata: {name: app, " +
        "namespace: a}\nspec: {chart: {spec: {chart: app, version: 1.0.0, " +
        "sourceRef: {kind: HelmRepository, name: r}}}}\n";
      const repository =
        "apiVersion: source.toolkit.fluxcd.io/v1\nkind: HelmRepository\n" +
        "metadata: {name: r, namespace: a}\nspec: {url: https://user:s3cret@charts.example.com}\n";
      const args = {
        fileName: "clusters/app.yaml",
        content: release,
        files: [{ fileName: "sources/r.yaml", content: repository }],
      };
      interface Flux extends Sections {
        results: { ok: true; notes?: string[]; file: { deps: Record<string, unknown>[] } }[];
      }
      // Forced: flux's default patterns match neither file, so they cannot choose.
      const forced = (await call("extract_deps", { ...args, manager: "flux" })) as Flux;
      expect(forced.results[0]?.file.deps).toMatchObject([
        { registryUrls: ["https://charts.example.com"] },
      ]);
      expect(JSON.stringify(forced)).not.toContain("s3cret");

      const run = (await call("run_config", {
        content: JSON.stringify({ flux: { managerFilePatterns: ["/^clusters\\//"] } }),
      })) as { runId: string };
      const picked = (await call("extract_deps", { ...args, runId: run.runId })) as Flux;
      expect(picked.results[0]?.file.deps).toMatchObject([{ skipReason: "unknown-registry" }]);
      expect(picked.notes.join()).toContain("looked at sources/r.yaml");
    });

    test("names a file that nothing looked at, and refuses one passed twice", async () => {
      const file = { fileName: "docs/.npmrc", content: "registry=https://r.example.com/" };
      const args = { fileName: "package.json", content: PACKAGE_JSON };
      const report = (await call("extract_deps", { ...args, files: [file] })) as Sections;
      expect(report.notes.join()).toContain("looked at docs/.npmrc");
      await expect(call("extract_deps", { ...args, files: [args] })).rejects.toThrow(/twice/);
    });
  });

  test("a typo'd argument is a schema rejection naming the key", async () => {
    await expect(
      call("extract_deps", { fileName: "package.json", content: "{}", mangaer: "npm" }),
    ).rejects.toThrow(/mangaer/);
  });
});

/**
 * H2 (roadmap 068): a held `config:recommended` trace measured ~165 MB, 76 MB
 * of it events and 75 MB of THAT the logger shim's raw `log` records — which
 * nothing on this path reads. Four held runs were 713 MB of heap, in a process
 * an MCP host keeps alive for the length of a working session.
 */
describe("held runs carry only what the tools read", () => {
  test("a session holds three runs — the before/after oracle needs two", () => {
    expect(DEFAULT_RUN_LIMIT).toBe(3);
  });

  test("the held trace has no log events, and every tool still answers", async () => {
    const store = new RunStore();
    await close();
    await connect({ store });

    const runId = await runConfig(CONFIG);
    const held = store.get(runId);
    expect(held.result.events.length).toBeGreaterThan(0);
    expect(held.result.events.some((event) => event.kind === "log")).toBe(false);

    // Every drill-down answers from the stripped trace: the derivations index
    // stage/migration/preset events, and the tree, provenance and resolved
    // projections read no events at all.
    const summary = (await call("run_config", {
      fileName: "renovate.json",
      content: CONFIG,
    })) as { digest: string; treeSummary: { resolved: number } };
    expect(summary.digest).toContain("Renovate accepted this config");
    expect(summary.treeSummary.resolved).toBe(1);
    const tree = (await call("get_preset_tree", { runId })) as {
      root: { children: unknown[] };
    };
    expect(tree.root.children).toHaveLength(1);
    const provenance = (await call("get_provenance", { runId, key: "labels" })) as {
      winner: string;
    };
    expect(provenance.winner).toBe("repo");
    const resolved = (await call("get_resolved_config", { runId })) as {
      config: { extends: string[] };
    };
    expect(resolved.config.extends).toEqual([":dependencyDashboard"]);
    const explained = (await call("explain_message", {
      runId,
      message: "Configuration option `labels` should be a list (Array)",
    })) as { severity: string | null; message: string };
    // CONFIG is a clean run, so it holds no message with this text and nothing
    // decides its severity — the explanation is still the library's.
    expect(explained.severity).toBeNull();
    expect(explained.message).toContain("labels");
    const sim = (await call("simulate", { runId, dep: { depName: "react" } })) as {
      rules: unknown[];
    };
    expect(Array.isArray(sim.rules)).toBe(true);
  });
});

/**
 * Roadmap 073's acceptance criteria, as invariants over the tool surface rather
 * than as examples — they are what stops the payload from silently regrowing.
 *
 * The thesis they encode: the old default answer did not fit the transport
 * budget, so it was ALREADY incomplete — elided into a first/last window chosen
 * by byte arithmetic, with no relation to what was asked. The choice was never
 * between a complete answer and a narrowed one; it was between arbitrary
 * incompleteness and deliberate incompleteness that hands back a map.
 */
describe("focused by default", () => {
  const DEP = { depName: "react", packageName: "react", currentValue: "17", newValue: "18" };

  /**
   * Invariant 1. Every tool's DEFAULT answer comes back whole on the biggest
   * run there is. Only the named bulk surfaces may truncate — asserted below,
   * so this test cannot pass by the elision having quietly stopped working.
   */
  test("no default answer is elided, on a config:best-practices run", async () => {
    const runId = await runConfig(BEST_PRACTICES);
    const calls: [string, Record<string, unknown>][] = [
      ["get_final_config", { runId }],
      ["get_preset_tree", { runId }],
      ["get_preset_node", { runId, node: "config:best-practices" }],
      ["get_provenance", { runId }],
      ["get_provenance", { runId, key: "packageRules" }],
      ["get_provenance", { runId, key: "labels" }],
      ["simulate", { runId, dep: DEP }],
      ["compare_simulations", { runId, dep: DEP }],
      ["get_option_docs", { name: "minimumReleaseAge" }],
      [
        "extract_deps",
        { fileName: "package.json", content: '{"dependencies":{"react":"17.0.0"}}' },
      ],
    ];
    for (const [name, args] of calls) {
      const payload = (await call(name, args)) as { truncated?: boolean; hint?: string };
      expect(payload.truncated, `${name} ${JSON.stringify(args)}`).toBeUndefined();
    }
  });

  test("the named bulk surfaces still truncate — the test above has teeth", async () => {
    const runId = await runConfig(BEST_PRACTICES);
    const full = (await call("simulate", { runId, dep: DEP, detail: "full" })) as {
      truncated?: boolean;
    };
    expect(full.truncated).toBe(true);
    const body = (await call("get_preset_node", {
      runId,
      node: "config:best-practices",
      body: "resolved",
    })) as { truncated?: boolean };
    expect(body.truncated).toBe(true);
  });

  /**
   * Invariant 2. For every narrowing, the default payload carries both a COUNT
   * of what was withheld and the literal parameter that returns it. A key that
   * simply vanishes is indistinguishable from a bug.
   */
  test("every narrowing states its count and its own reversal", async () => {
    const runId = await runConfig(BEST_PRACTICES);
    const sim = (await call("simulate", { runId, dep: DEP })) as {
      ruleFilter: { total: number; shown: number; hidden: number };
      configView: { scope: string; droppedGlobalOnly?: number };
      notes: string[];
    };
    // The rule list: counts, and the two parameters that widen it.
    expect(sim.ruleFilter.hidden).toBe(sim.ruleFilter.total - sim.ruleFilter.shown);
    expect(sim.ruleFilter.hidden).toBeGreaterThan(0);
    const notes = sim.notes.join(" ");
    expect(notes).toContain('`verdict: "all"`');
    expect(notes).toContain("`rule: N`");
    // The per-dependency config: the class it dropped, counted, and the scope
    // that keeps it.
    expect(sim.configView.droppedGlobalOnly).toBe(113);
    expect(notes).toContain('detail: "full"');

    const comparison = (await call("compare_simulations", { runId, dep: DEP })) as {
      identity: { counts: { signatureChanges: number } };
      notes: string[];
    };
    expect(comparison.identity.counts).toBeDefined();
    expect(comparison.notes.join(" ")).toContain('`detail: "rules"`');

    const config = (await call("get_final_config", { runId })) as {
      configIndex: unknown[];
      note: string;
    };
    expect(config.configIndex.length).toBeGreaterThan(0);
    expect(config.note).toContain("keys");
  });

  /**
   * Invariant 3, first half: a dependency without `sourceUrl` against a config
   * whose preset rules read it. The rules lose to an unset field, report a plain
   * `no-match`, and the DEFAULT answer still says so.
   */
  test("the default answer still reports the rules an unset field cost", async () => {
    const runId = await runConfig(MIXED_RULES);
    const sim = (await call("simulate", { runId, dep: { depName: "react" } })) as {
      missingInputs: { rules: number; groups: { fieldList: string }[] };
      notes: string[];
      ruleFilter: { verdict: string; hidden: number };
    };
    expect(sim.ruleFilter.verdict).toBe("notable");
    expect(sim.ruleFilter.hidden).toBeGreaterThan(0);
    expect(sim.missingInputs.rules).toBe(2);
    expect(sim.missingInputs.groups.map((group) => group.fieldList)).toContain("sourceUrl");
    expect(sim.notes.join(" ")).toContain('`verdict: "no-input"` lists them.');
  });

  /**
   * Invariant 3, second half — the BLOCKER this layer had to fix first. A clause
   * whose matcher throws is `state: "error"` and pushes its rule to
   * `verdict: "no-match"`, which the old `notable` predicate dropped. "The tool
   * could not evaluate this rule" is the last thing that may go missing.
   */
  test("the default answer keeps a rule the tool could not evaluate, and counts it", async () => {
    const runId = await runConfig(CONDA_RULES);
    const sim = (await call("simulate", {
      runId,
      dep: { depName: "react", versioning: "conda", currentValue: "1.2.3" },
    })) as {
      rules: { index: number; verdict: string; clauses: { state: string }[] }[];
      evaluationErrors: { rules: number; selectors: string[]; sampleRuleIndexes: number[] };
      ruleFilter: { verdict: string };
      notes: string[];
    };
    expect(sim.ruleFilter.verdict).toBe("notable");
    const errored = sim.rules.find((rule) => rule.index === 0);
    expect(errored?.verdict).toBe("no-match");
    expect(errored?.clauses[0]?.state).toBe("error");
    expect(sim.evaluationErrors).toMatchObject({
      rules: 1,
      selectors: ["matchCurrentVersion"],
      sampleRuleIndexes: [0],
    });
    expect(sim.notes.join(" ")).toContain('`verdict: "error"` lists them.');
    // And the facet that lists them is in the schema an agent reads.
    const onlyErrors = (await call("simulate", {
      runId,
      dep: { depName: "react", versioning: "conda", currentValue: "1.2.3" },
      verdict: "error",
    })) as { rules: { index: number }[] };
    expect(onlyErrors.rules.map((rule) => rule.index)).toEqual([0]);
  });

  /**
   * Invariant 4: `rule: N` returns the row `verdict: "all"` shows at index N —
   * which is what makes `missingInputs.sampleRuleIndexes` actionable, since the
   * rows it points at are exactly the ones the default view hides.
   */
  test("rule: N round-trips against the row verdict: all holds there", async () => {
    const runId = await runConfig(MIXED_RULES);
    const dep = { depName: "react" };
    const all = (await call("simulate", { runId, dep, verdict: "all" })) as {
      rules: Record<string, unknown>[];
      missingInputs: { groups: { sampleRuleIndexes: number[] }[] };
    };
    const sampled = all.missingInputs.groups.flatMap((group) => group.sampleRuleIndexes);
    expect(sampled.length).toBeGreaterThan(0);
    for (const index of sampled) {
      const one = (await call("simulate", { runId, dep, rule: index })) as {
        rules: Record<string, unknown>[];
        ruleFilter: Record<string, unknown>;
      };
      expect(one.rules).toHaveLength(1);
      // The single row additionally carries its `origin` — the list omits it on
      // rows that did not match, one row can afford it.
      const { origin: _origin, ...row } = one.rules[0] ?? {};
      expect(row).toEqual(all.rules[index]);
      expect(one.ruleFilter).toMatchObject({ rule: index, shown: 1 });
    }
  });

  test("rule: N wins over the facets, and out of range names the total", async () => {
    const runId = await runConfig(MIXED_RULES);
    const dep = { depName: "react" };
    // Rule 3 is a genuine mismatch — hidden by `notable` and by `matched`.
    const one = (await call("simulate", { runId, dep, rule: 3, verdict: "matched" })) as {
      rules: { index: number; verdict: string; origin?: unknown }[];
      ruleFilter: { verdict: string; rule: number };
      notes: string[];
    };
    expect(one.rules.map((rule) => rule.index)).toEqual([3]);
    expect(one.rules[0]?.origin).toBeDefined();
    // The facets report `all`: none of them produced this list, and saying
    // `verdict: "matched"` about a row it hides would be a claim, not a fact.
    expect(one.ruleFilter).toMatchObject({ verdict: "all", source: "all", rule: 3 });
    expect(one.notes.join(" ")).toContain("ONLY merged rule 3");

    await expect(call("simulate", { runId, dep, rule: 99 })).rejects.toThrow(
      /evaluated 4 merged packageRules; there is no rule 99/,
    );
  });

  test("the tool descriptions name the default and its reversals", async () => {
    const { tools } = await client.listTools();
    const simulate = tools.find((tool) => tool.name === "simulate");
    expect(simulate?.description).toContain('verdict: "notable"');
    expect(simulate?.description).toContain('`verdict: "all"`');
    expect(simulate?.description).toContain("`rule: N`");
    expect(simulate?.description).toContain("`evaluationErrors`");
    const compare = tools.find((tool) => tool.name === "compare_simulations");
    expect(compare?.description).toContain("detail: ");
    expect(compare?.description).toContain("matchedInBoth");
  });
});
