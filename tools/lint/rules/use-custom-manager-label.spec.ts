import { ruleTester } from "../rule-tester.ts";
import rule from "./use-custom-manager-label.ts";

ruleTester.run("use-custom-manager-label", rule, {
  valid: [
    "isCustomManagerLabel(manager);",
    "customManagerLabel(type);",
    'manager.startsWith("npm.");',
    "const s = `custom`;",
    "const s = `${prefix}.custom`;",
  ],
  invalid: [
    { code: 'manager.startsWith("custom.");', errors: [{ messageId: "useCustomManagerLabel" }] },
    { code: "const s = `custom.${type}`;", errors: [{ messageId: "useCustomManagerLabel" }] },
  ],
});
