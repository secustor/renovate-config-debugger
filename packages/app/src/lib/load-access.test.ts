import { describe, expect, test } from "vitest";
import {
  guardAfterLoad,
  hasTokenRule,
  loadHostProblem,
  repoOnServer,
  resolveLoadHost,
} from "./load-access";

const PUBLIC = { platform: "github", endpoint: "https://api.github.com" };
const CORP = { platform: "gitlab", endpoint: "https://git.corp.example/gitlab/api/v4" };

describe("resolveLoadHost", () => {
  test("a bare reference is on the platform in force", () => {
    expect(resolveLoadHost("owner/repo", PUBLIC, null)).toMatchObject({
      origin: "context",
      host: "github.com",
    });
    expect(resolveLoadHost("group/app", CORP, null)).toMatchObject({
      host: "git.corp.example",
      endpoint: CORP.endpoint,
    });
    expect(resolveLoadHost("owner/repo", { platform: "azure", endpoint: "" }, null)).toBeNull();
  });

  test("a cleared endpoint is the platform's default, and loads", () => {
    const target = resolveLoadHost("group/app", { platform: "gitlab", endpoint: "" }, null);
    expect(target).toMatchObject({ origin: "context", host: "gitlab.com", endpoint: "" });
    expect(target && loadHostProblem(target)).toBeNull();
  });

  test("a public host brings its own endpoint", () => {
    expect(resolveLoadHost("https://gitlab.com/g/a", PUBLIC, null)).toEqual({
      origin: "known",
      host: "gitlab.com",
      platform: "gitlab",
      endpoint: "https://gitlab.com/api/v4",
    });
  });

  test("an unknown host is guessed from its name, or asked about", () => {
    expect(resolveLoadHost("gitlab.example.com/g/a", PUBLIC, null)).toMatchObject({
      platform: "gitlab",
      endpoint: "https://gitlab.example.com/api/v4",
    });
    const unknown = resolveLoadHost("code.example.com/g/a", PUBLIC, null);
    expect(unknown).toMatchObject({ platform: null, endpoint: "" });
    expect(unknown && loadHostProblem(unknown)).toContain("Choose what code.example.com runs");
  });

  test("the host in force keeps the endpoint it was set up with", () => {
    expect(resolveLoadHost("git.corp.example/g/a", CORP, null)).toMatchObject({
      platform: "gitlab",
      endpoint: CORP.endpoint,
    });
  });

  test("answers given for one host do not follow the reference to another", () => {
    const edit = { host: "code.example.com", platform: "gitea" } as const;
    expect(resolveLoadHost("code.example.com/g/a", PUBLIC, edit)).toMatchObject({
      platform: "gitea",
      endpoint: "https://code.example.com",
    });
    expect(resolveLoadHost("other.example.com/g/a", PUBLIC, edit)?.platform).toBeNull();
  });
});

describe("repoOnServer", () => {
  test("drops the path the server is installed under", () => {
    expect(repoOnServer("gitlab/group/app", CORP.endpoint)).toBe("group/app");
    expect(repoOnServer("gitlab/group/app", `${CORP.endpoint}/`)).toBe("group/app");
    expect(repoOnServer("git/org/app", "https://code.example.com/git/")).toBe("org/app");
  });

  test("leaves every other path alone", () => {
    expect(repoOnServer("group/app", CORP.endpoint)).toBe("group/app");
    expect(repoOnServer("gitlab/app", CORP.endpoint)).toBe("gitlab/app");
    expect(repoOnServer("api/v4/app", "https://gitlab.example.com/api/v4")).toBe("api/v4/app");
    expect(repoOnServer("org/app", "")).toBe("org/app");
  });
});

describe("guardAfterLoad", () => {
  const endpoint = "https://gitlab.b.example/api/v4";
  const byHand = {
    context: { platform: "gitlab", endpoint },
    replacesContext: true,
    confirmedEndpoint: null,
  };
  const previous = {
    endpoints: ["https://gitlab.a.example/api/v4"],
    host: "https://gitlab.a.example/api/v4",
    acknowledged: true,
  };

  test("a second server loaded by hand gets the reminder, not the banner", () => {
    expect(guardAfterLoad({ ...byHand, standing: previous })).toEqual({
      endpoints: [endpoint],
      host: endpoint,
      acknowledged: true,
    });
  });

  test("a link's config naming that server with a trailing slash raises no banner", () => {
    const context = { ...byHand.context, globalConfig: { endpoint: `${endpoint}/` } };
    expect(guardAfterLoad({ ...byHand, context, standing: previous })?.acknowledged).toBe(true);
  });

  test("an agreement covers the platform it was given for", () => {
    const load = { ...byHand, confirmedEndpoint: endpoint, standing: previous };
    const guardUnder = (globalConfig: Record<string, unknown>) =>
      guardAfterLoad({ ...load, context: { ...byHand.context, globalConfig } });
    expect(guardUnder({ platform: "gitlab", endpoint })).toBeNull();
    expect(guardUnder({ platform: "forgejo", endpoint })?.endpoints).toEqual([endpoint]);
    // On its own default host the other platform's token is where it belongs.
    expect(guardUnder({ platform: "forgejo" })).toBeNull();
  });

  test("a link's config naming another server keeps the banner", () => {
    const context = { ...byHand.context, globalConfig: { endpoint: "https://evil.example" } };
    expect(guardAfterLoad({ ...byHand, context, standing: previous })?.acknowledged).toBe(false);
  });
});

const rule = (host: string, hostType: string) => [{ host, hostType, token: "t" }];

describe("hasTokenRule", () => {
  const endpoint = "https://gitlab.example.com/api/v4";

  test("matches the host or a parent domain, for this platform", () => {
    expect(hasTokenRule(rule("gitlab.example.com", "gitlab"), "gitlab", endpoint)).toBe(true);
    expect(hasTokenRule(rule("example.com", "any"), "gitlab", endpoint)).toBe(true);
    expect(hasTokenRule(rule("gitlab.example.com", "npm"), "gitlab", endpoint)).toBe(false);
    expect(hasTokenRule(rule("lab.example.com", "any"), "gitlab", endpoint)).toBe(false);
  });
});
