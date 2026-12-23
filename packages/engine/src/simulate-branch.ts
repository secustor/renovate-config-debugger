import { isNonEmptyString, isNumber, isPlainObject, isString } from "./is";
import {
  compileTemplate,
  generateBranchName,
  getDefaultConfig,
  getVersioningApi,
  parseUrl,
  withoutUrlCredentials,
} from "./renovate-adapter";

type Config = Record<string, unknown>;

/** The branch Renovate would create for one simulated update. */
export interface SimulatedBranch {
  /** `{newMajor}` and the like stand for a value the update does not give. */
  branchName: string;
  /** Compiled. Absent for an ungrouped update and for a replacement. */
  groupName?: string;
  groupSlug?: string;
  /** The groupName Renovate ignores, because the update is a replacement. */
  ignoredGroupName?: string;
  /** Update fields the branch name reads and the simulated update lacks. */
  missing: string[];
  /** Set for a pending update: whether `internalChecksFilter` holds it back. */
  pending?: boolean;
}

/** What the branch name reads, by the update field that gives it; an unset one is
 *  made visible in the name. */
const NAME_INPUTS = {
  newMajor: "newMajor",
  newMinor: "newMinor",
  datasource: "datasource",
  depNameSanitized: "depName",
} as const;

/** Survives slugify and the branch name clean-up unchanged. */
const placeholder = (field: string): string => `unset${field.toLowerCase()}unset`;

/** Upstream `sanitizeDepName`; its module imports every manager. */
export function sanitizeDepName(depName: string): string {
  return withoutUrlCredentials(depName)
    .replace(/\$\{[^}]+\}\/?/g, "")
    .replace(/[${}]/g, "")
    .replace("@types/", "")
    .replace("@", "")
    .replace(/\//g, "-")
    .replace(/\s+/g, "-")
    .replace(/:/g, "-")
    .replace(/-+/, "-")
    .toLowerCase();
}

/** The template fields upstream `applyUpdateConfig` derives. */
export function derivedFields({ depName, newName, sourceUrl }: Config): Config {
  const path = isString(sourceUrl) ? parseUrl(sourceUrl)?.pathname : undefined;
  const repo = path?.replace(/^\//, "");
  return {
    ...(isNonEmptyString(depName) ? { depNameSanitized: sanitizeDepName(depName) } : {}),
    ...(isNonEmptyString(newName) ? { newNameSanitized: sanitizeDepName(newName) } : {}),
    ...(repo
      ? {
          sourceRepoSlug: repo.replace(/\//g, "-").replace(/-+/g, "-"),
          sourceRepo: repo,
          sourceRepoOrg: repo.replace(/\/.*/g, ""),
          sourceRepoName: repo.replace(/.*\//g, ""),
        }
      : {}),
  };
}

/** The lookup's `newMajor`/`newMinor`. A simple range such as `^18.2.0` counts
 *  as its own version, because the lookup writes the new version into it. */
export function newVersionParts(config: Config): { newMajor?: number; newMinor?: number } {
  const value = config.newVersion ?? config.newValue;
  if (!isString(value)) {
    return {};
  }
  try {
    const versioning = getVersioningApi(
      isString(config.versioning) ? config.versioning : undefined,
    );
    const version = [value, value.replace(/^\s*[~^=]+\s*/, "")].find((text) =>
      versioning.isVersion(text),
    );
    if (version === undefined) {
      return {};
    }
    const newMajor = versioning.getMajor(version);
    const newMinor = versioning.getMinor(version);
    return {
      ...(newMajor === null ? {} : { newMajor }),
      ...(newMinor === null ? {} : { newMinor }),
    };
  } catch {
    // The browser build has no conda versioning; the branch name then says which part is unset.
    return {};
  }
}

async function sha512Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const text = (value: unknown): string => (isString(value) ? value : "");

/** Upstream's `hashedBranchLength` arm. Its hash needs node:crypto, which the
 *  browser build replaces with a stand-in that gives other digests. */
async function hashedBranchName(update: Config, length: number): Promise<string> {
  const compile = (template: string) => compileTemplate(template, update);
  const topic = compile(text(update.additionalBranchPrefix)) + compile(text(update.branchTopic));
  const input = withoutUrlCredentials(compile(compile(topic)));
  const prefix = text(update.branchPrefix);
  return `${prefix}${(await sha512Hex(input)).slice(0, Math.max(length - prefix.length, 6))}`;
}

/**
 * Renovate's own `generateBranchName` on the config the rules produced.
 * `isLockfileUpdate`: the update changes the lock file only, which the default
 * branch topic names. Throws when a template does not compile, as Renovate does.
 */
export async function simulateBranch(
  config: Config,
  isLockfileUpdate: boolean,
): Promise<SimulatedBranch> {
  const isMaintenance = config.updateType === "lockFileMaintenance";
  const { group, branchName, branchPrefix, branchTopic, additionalBranchPrefix } =
    getDefaultConfig() as Config;
  const update: Config = {
    branchName,
    branchPrefix,
    branchTopic,
    additionalBranchPrefix,
    ...config,
    ...(isMaintenance ? {} : { ...newVersionParts(config), ...derivedFields(config) }),
    ...(isLockfileUpdate ? { isLockfileUpdate } : {}),
    group: isPlainObject(config.group) ? config.group : group,
  };
  const inputs = Object.entries(NAME_INPUTS);
  for (const [field, name] of inputs) {
    update[field] = config[field] ?? update[field] ?? placeholder(name);
  }
  const ignored =
    update.updateType === "replacement" && isNonEmptyString(update.groupName)
      ? update.groupName
      : undefined;
  const length = update.hashedBranchLength;
  delete update.hashedBranchLength;
  generateBranchName(update);
  let name = text(update.branchName);
  const missing = inputs.map(([, field]) => field).filter((f) => name.includes(placeholder(f)));
  if (isNumber(length) && length > 0 && missing.length === 0) {
    name = await hashedBranchName(update, length);
  }
  let slug = text(update.groupSlug);
  for (const field of missing) {
    name = name.replaceAll(placeholder(field), `{${field}}`);
    slug = slug.replaceAll(placeholder(field), `{${field}}`);
  }
  return {
    branchName: name,
    ...(ignored === undefined && isNonEmptyString(update.groupName)
      ? { groupName: update.groupName, groupSlug: slug }
      : {}),
    ...(ignored === undefined ? {} : { ignoredGroupName: ignored }),
    missing,
  };
}
