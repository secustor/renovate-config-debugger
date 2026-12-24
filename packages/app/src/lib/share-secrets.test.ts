import { describe, expect, test } from "vitest";
import { withoutSecrets } from "./share-secrets";

describe("withoutSecrets", () => {
  test("drops credentials at any depth and names what it dropped", () => {
    const { config, removed } = withoutSecrets({
      platform: "gitlab",
      token: "glpat-1",
      secrets: { NPM: "x" },
      hostRules: [
        { matchHost: "a.example", token: "t" },
        { matchHost: "b.example", username: "bot", password: "p" },
      ],
    });
    expect(config).toEqual({
      platform: "gitlab",
      hostRules: [{ matchHost: "a.example" }, { matchHost: "b.example", username: "bot" }],
    });
    expect(removed.toSorted()).toEqual(["password", "secrets", "token"]);
  });

  test("drops the options whose values can hold a credential", () => {
    const { config } = withoutSecrets({
      gitPrivateKeyPassphrase: "p",
      env: { TOKEN: "t" },
      processEnv: { AWS_SECRET_ACCESS_KEY: "k" },
      customEnvVariables: { TOKEN: "t" },
      dockerCliOptions: "--env TOKEN=t",
      redisUrl: "redis://:p@cache.example",
      hostRules: [{ matchHost: "a.example", headers: { Authorization: "t" } }],
    });
    expect(config).toEqual({ hostRules: [{ matchHost: "a.example" }] });
  });

  test("leaves a config without credentials as it is", () => {
    const config = { extends: ["config:recommended"], packageRules: [{ automerge: true }] };
    expect(withoutSecrets(config)).toEqual({ config, removed: [] });
  });
});
