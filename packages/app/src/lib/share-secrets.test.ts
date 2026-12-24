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

  test("leaves a config without credentials as it is", () => {
    const config = { extends: ["config:recommended"], packageRules: [{ automerge: true }] };
    expect(withoutSecrets(config)).toEqual({ config, removed: [] });
  });
});
