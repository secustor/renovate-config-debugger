import { describe, expect, it } from "vitest";
import { templateVariables } from "./template-variables";

describe("templateVariables", () => {
  it.each([
    ["plain text", []],
    ["x/{{packageName}}", ["packageName"]],
    ["{{{ depName }}}-{{~newMajor~}}", ["depName", "newMajor"]],
    ["{{replace '^@a/' 'b' packageName}}", ["packageName"]],
    ["{{lowercase (replace 'x' \"{{\" depName)}}", ["depName"]],
    ["{{#if isMajor}}{{groupName}}{{else}}{{this}}{{/if}}", ["isMajor", "groupName"]],
    ["{{#each upgrades as |u|}}{{../depName}}{{/each}}", ["upgrades", "depName"]],
    ["{{releases.0.version}}{{! packageFile }}{{env.TOKEN}}", ["releases"]],
  ])("%s", (template, expected) => {
    expect(templateVariables(template)).toEqual(expected);
  });
});
