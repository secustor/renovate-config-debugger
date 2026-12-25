import { expect, test } from "vitest";
import { readNames } from "./renovate-names";

const PRESETS = "lib/config/presets/internal";

/** The shapes Renovate's sources use, one of each. */
const SOURCES: Record<string, string> = {
  "lib/config/options/index.ts": `
    const options: Readonly<RenovateOptions>[] = [
      { name: 'rangeStrategy', allowedValues: ['auto', 'bump'] },
      { name: 'matchManagers', allowedValues: [...AllManagersListLiteral, 'custom'] },
      { name: 'labels' },
    ];`,
  [`${PRESETS}/index.ts`]: `
    import * as defaultPreset from './default.preset.ts';
    import * as groupPreset from './group.preset.ts';
    import * as monorepoPreset from './monorepos.preset.ts';
    import { presets as replacementPresets } from './replacements.preset.ts';
    import * as securityPreset from './security.preset.ts';
    export const groups: Record<string, Record<string, Preset>> = {
      default: defaultPreset.presets,
      group: groupPreset.presets,
      monorepo: monorepoPreset.presets,
      replacements: replacementPresets,
      security: securityPreset.presets,
    };`,
  [`${PRESETS}/default.preset.ts`]: "export const presets = { 'approve-all': {}, label: {} };",
  [`${PRESETS}/group.preset.ts`]: `
    const staticGroups = { all: {} };
    const config: any = { ...staticGroups };
    for (const monorepo of Object.keys(monorepos.presets)) { config[name] = {}; }
    config.monorepos = {};
    export const presets: Record<string, Preset> = config;`,
  [`${PRESETS}/replacements.preset.ts`]: `
    const mui: PresetTemplate = { title: 'material-ui-to-mui' };
    addPresets(presets, mui);`,
  [`${PRESETS}/security.preset.ts`]: `
    const minimumReleaseAgeDatasources: Partial<Record<string, string>> = { crate: '3 days' };
    export const presets = { ...loadMinimumReleaseAgePresets() };`,
  "lib/data/monorepo.json": '{"$schema":"x","repoGroups":{"babel":""},"orgGroups":{"aws":""}}',
  "lib/data/replacements.json": '{"$schema":"x","all":{}}',
  "lib/modules/manager/api.ts":
    "import * as cargo from './cargo/index.ts';\napi.set('cargo', cargo);",
  "lib/modules/datasource/api.ts": "import { CrateDatasource } from './crate/index.ts';",
  "lib/modules/versioning/api.ts":
    "import type { VersioningApi } from './types.ts';\nimport semver from './semver/index.ts';",
};

const read = (sources: Record<string, string>) => (path: string) => sources[path] ?? "";

test("reads every kind of name", () => {
  const names = readNames(read(SOURCES));
  expect(Object.fromEntries(Object.entries(names).map(([kind, set]) => [kind, [...set]]))).toEqual({
    options: ["rangeStrategy", "matchManagers", "labels"],
    values: ["rangeStrategy=auto", "rangeStrategy=bump", "matchManagers=*", "labels=*"],
    presets: [
      ":approve-all",
      ":label",
      "group:all",
      "group:monorepos",
      "group:babelMonorepo",
      "group:awsMonorepo",
      "monorepo:babel",
      "monorepo:aws",
      "replacements:all",
      "replacements:material-ui-to-mui",
      "security:minimumReleaseAgeCrate",
    ],
    managers: ["cargo"],
    datasources: ["crate"],
    versionings: ["semver"],
  });
});

test("an unknown shape fails instead of losing names", () => {
  const path = `${PRESETS}/default.preset.ts`;
  const computed = { ...SOURCES, [path]: "export const presets = { ...loadPresets() };" };
  expect(() => readNames(read(computed))).toThrow(`${path}: \`presets\` has a key`);
  const called = { ...SOURCES, [path]: "export const presets = loadPresets();" };
  expect(() => readNames(read(called))).toThrow(`${path}: \`presets\` is not an object literal`);
});
