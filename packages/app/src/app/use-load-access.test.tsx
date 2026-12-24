import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import { useCustomHostRules, useHostTokens } from "@/hooks/use-host-tokens";
import type { LoadHost } from "@/lib/load-access";
import { useLoadAccess } from "./use-load-access";

const CORP = "https://gitlab.corp.example/api/v4";

function mount(reference: string, signedIn = false) {
  return renderHook(
    (props: { reference: string }) => {
      const hostTokens = useHostTokens();
      const customHostRules = useCustomHostRules();
      const access = useLoadAccess({
        platform: "github",
        endpoint: "https://api.github.com",
        reference: props.reference,
        guarded: false,
        signedIn,
        hostTokens,
        customHostRules,
      });
      return { access, hostTokens, rules: customHostRules.rules };
    },
    { initialProps: { reference } },
  );
}

function targetOf(hook: ReturnType<typeof mount>): LoadHost {
  const { target } = hook.result.current.access.view;
  if (target === null) {
    throw new Error("no target");
  }
  return target;
}

describe("useLoadAccess", () => {
  beforeEach(() => sessionStorage.clear());

  test("a token for an unknown server is stored for that server alone", () => {
    const hook = mount("gitlab.corp.example/g/a");
    act(() => hook.result.current.access.view.onTokenChange("glpat-corp"));
    expect(hook.result.current.access.confirmedEndpoint(targetOf(hook))).toBe(CORP);
    act(() => void hook.result.current.access.commitToken(targetOf(hook)));
    expect(hook.result.current.rules).toEqual([
      { host: "gitlab.corp.example", hostType: "gitlab", token: "glpat-corp" },
    ]);
    expect(hook.result.current.hostTokens.every(({ value }) => value === "")).toBe(true);
  });

  test("a gitlab.com token is no agreement to use another GitLab server", () => {
    const hook = mount("gitlab.corp.example/g/a");
    act(() => hook.result.current.hostTokens.find(({ id }) => id === "gitlab")?.onChange("glpat"));
    expect(hook.result.current.access.view.hasCredential).toBe(false);
    expect(hook.result.current.access.confirmedEndpoint(targetOf(hook))).toBeNull();
  });

  test("a blank token is no agreement either", () => {
    const hook = mount("gitlab.corp.example/g/a");
    act(() => hook.result.current.access.view.onTokenChange("  "));
    expect(hook.result.current.access.confirmedEndpoint(targetOf(hook))).toBeNull();
  });

  test("another token for github.com is used over the sign-in", () => {
    const hook = mount("github.com/o/r", true);
    act(() => hook.result.current.access.view.onTokenChange("ghp_other"));
    act(() => void hook.result.current.access.commitToken(targetOf(hook)));
    expect(hook.result.current.rules).toEqual([
      { host: "api.github.com", hostType: "github", token: "ghp_other" },
    ]);
  });

  test("a typed token does not follow the reference to another server", () => {
    const hook = mount("gitlab.corp.example/g/a");
    act(() => hook.result.current.access.view.onTokenChange("glpat-corp"));
    hook.rerender({ reference: "gitlab.evil.example/g/a" });
    expect(hook.result.current.access.view.token).toBe("");
    expect(hook.result.current.access.confirmedEndpoint(targetOf(hook))).toBeNull();
  });
});
