import { defineRule } from "@oxlint/plugins";

/** Bans hand-rolled `custom.<type>` label checks and builders; use `@/lib/custom-manager-label`. */
export default defineRule({
  meta: {
    type: "suggestion",
    messages: {
      useCustomManagerLabel:
        "Use `isCustomManagerLabel` / `customManagerLabel` from `@/lib/custom-manager-label` instead of hand-rolling the `custom.<type>` manager label.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        const [arg] = node.arguments;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier" &&
          callee.property.name === "startsWith" &&
          arg?.type === "Literal" &&
          arg.value === "custom."
        ) {
          context.report({ node, messageId: "useCustomManagerLabel" });
        }
      },
      TemplateLiteral(node) {
        if (node.expressions.length > 0 && node.quasis[0]?.value.raw.startsWith("custom.")) {
          context.report({ node, messageId: "useCustomManagerLabel" });
        }
      },
    };
  },
});
