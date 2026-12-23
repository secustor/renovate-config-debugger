import { renovateVersion } from "@renovate-config-debugger/engine";
import { isString } from "@renovate-config-debugger/engine/is";
import { type DatasourceFacts, loadDatasourceFacts } from "../generated-data";
import { CliError } from "../io";
import { closestDatasources } from "./datasource-names";

/**
 * "What can this datasource deliver?" — behind `rcd docs --datasource` and the MCP server's
 * `get_datasource_facts`, and the notes `simulate` derives from it.
 */

/** Every `custom.<name>` is the one `custom` datasource with the user's own transform. */
function idOf(name: string): string {
  return name.startsWith("custom.") ? "custom" : name;
}

export async function askDatasourceFacts(
  name: string,
): Promise<{ datasource: string } & DatasourceFacts> {
  const loaded = await loadDatasourceFacts();
  if (!loaded.ok) {
    throw new CliError(loaded.problem);
  }
  const { datasources } = loaded.data;
  const id = idOf(name);
  const facts = Object.hasOwn(datasources, id) ? datasources[id] : undefined;
  if (!facts) {
    const closest = closestDatasources(name);
    throw new CliError(
      `Renovate ${renovateVersion} has no datasource "${name}" — ` +
        (closest.length > 0
          ? `closest: ${closest.join(", ")}`
          : `it has: ${Object.keys(datasources).join(", ")}`),
    );
  }
  return { datasource: name, ...facts };
}

function ageNote(
  name: string,
  facts: DatasourceFacts,
  config: Record<string, unknown>,
): string | undefined {
  const age = config.minimumReleaseAge;
  if (facts.releaseTimestamps === "yes" || !isString(age) || !(Number.parseFloat(age) > 0)) {
    return undefined;
  }
  const effect =
    config.minimumReleaseAgeBehaviour === "timestamp-optional"
      ? 'As minimumReleaseAgeBehaviour is "timestamp-optional", minimumReleaseAge does not hold ' +
        "back an update without one."
      : `With minimumReleaseAge "${age}" and minimumReleaseAgeBehaviour "timestamp-required", ` +
        "an update without one stays pending however old it is. Exempt it with a packageRule.";
  const support =
    facts.releaseTimestamps === "no"
      ? "gives no release timestamps."
      : `does not always give release timestamps. ${facts.releaseTimestampsNote ?? ""}`;
  return `${name} ${support} ${effect}`;
}

function osvNote(
  name: string,
  facts: DatasourceFacts,
  config: Record<string, unknown>,
): string | undefined {
  if (facts.osvEcosystem !== null || config.osvVulnerabilityAlerts !== true) {
    return undefined;
  }
  const github = facts.githubAlertEcosystem
    ? ` GitHub's own alerts (ecosystem "${facts.githubAlertEcosystem}") still can.`
    : "";
  return `osvVulnerabilityAlerts cannot raise an alert for ${name}: OSV does not cover it in Renovate.${github}`;
}

/** What the datasource cannot deliver, only where this dependency's config relies on it. */
export async function datasourceLimitNotes(
  datasource: unknown,
  config: Record<string, unknown>,
): Promise<string[]> {
  const loaded = isString(datasource) ? await loadDatasourceFacts() : undefined;
  if (!isString(datasource) || !loaded?.ok) {
    return [];
  }
  const id = idOf(datasource);
  const facts = Object.hasOwn(loaded.data.datasources, id)
    ? loaded.data.datasources[id]
    : undefined;
  return facts
    ? [ageNote(datasource, facts, config), osvNote(datasource, facts, config)].filter(isString)
    : [];
}
