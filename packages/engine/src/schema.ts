import { isNullOrUndefined } from "./is";
import { getAllowedParents, getOptions } from "./renovate-options";
import schema from "renovate/renovate-schema.json";

/**
 * Property keys containing "%" (e.g. constraints.%goMod) break JSON-pointer
 * handling in schema tooling (decodeURIComponent throws on invalid escapes),
 * so they are dropped from the editor schema. Everything else is verbatim.
 */
function stripPercentKeys(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(stripPercentKeys);
  }
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (!key.includes("%")) {
        out[key] = stripPercentKeys(value);
      }
    }
    return out;
  }
  return node;
}

/** Renovate's own JSON schema, in lockstep with the pinned renovate version. */
export const renovateSchema: Record<string, unknown> = stripPercentKeys(schema) as Record<
  string,
  unknown
>;

/** The self-hosted layers a config document may be written for. */
export type SchemaLayer = "global" | "inherit";

type JsonSchema = Record<string, unknown>;
type RenovateOption = ReturnType<typeof getOptions>[number];

/** The options whose value is itself a config. */
const NESTED_CONFIGS: ReadonlySet<string> = new Set(["force", "onboardingConfig"]);

function valueSchema(option: RenovateOption): JsonSchema {
  const values = option.allowedValues === undefined ? {} : { enum: option.allowedValues };
  if (option.type === "array") {
    const items = { ...(option.subType === undefined ? {} : { type: option.subType }), ...values };
    const array = { type: "array", ...(Object.keys(items).length === 0 ? {} : { items }) };
    return option.allowString ? { oneOf: [array, { type: "string", ...values }] } : array;
  }
  if (NESTED_CONFIGS.has(option.name)) {
    return { type: "object", properties: renovateSchema["properties"] };
  }
  return { type: option.type, ...values };
}

/** Same description shape as the entries Renovate generates itself. */
function optionSchema(option: RenovateOption): JsonSchema {
  const url = `https://docs.renovatebot.com/self-hosted-configuration/#${option.name.toLowerCase()}`;
  return {
    description: `${option.description}\nSee also: ${url}`,
    markdownDescription: `${option.description}\n\nSee also: [${option.name}](${url})`,
    ...valueSchema(option),
    ...(isNullOrUndefined(option.default) ? {} : { default: option.default }),
  };
}

/**
 * The editor schema for a self-hosted layer. Renovate ships only the repository
 * one, which rejects every `globalOnly` option: a global config may use all of
 * them, an inherited config those declaring `inheritConfigSupport`.
 */
function buildLayerSchema(layer: SchemaLayer): JsonSchema {
  const properties: JsonSchema = { ...(renovateSchema["properties"] as JsonSchema) };
  const rejected: { required: string[] }[] = [];
  for (const option of getOptions()) {
    if (!option.globalOnly) {
      continue;
    }
    if (layer === "inherit" && !option.inheritConfigSupport) {
      rejected.push({ required: [option.name] });
    } else if (getAllowedParents(option)?.includes(".") ?? true) {
      properties[option.name] = optionSchema(option);
    }
  }
  const { not: _repositoryOnly, ...base } = renovateSchema;
  return {
    ...base,
    properties,
    ...(rejected.length === 0 ? {} : { not: { anyOf: rejected } }),
  };
}

const layerSchemas = new Map<SchemaLayer, JsonSchema>();

/** Cached: the editor's schema library memoizes on the object's identity. */
export function layerSchema(layer: SchemaLayer): JsonSchema {
  let built = layerSchemas.get(layer);
  if (built === undefined) {
    built = buildLayerSchema(layer);
    layerSchemas.set(layer, built);
  }
  return built;
}
