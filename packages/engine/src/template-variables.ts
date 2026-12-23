/** Words Handlebars reads as syntax rather than as a variable. */
const NOT_VARIABLES = new Set(["else", "this", "as", "true", "false", "null", "undefined", "env"]);

/** The variable names a Handlebars template reads, top-level segment only. */
export function templateVariables(template: string): string[] {
  const names = new Set<string>();
  for (const [, body = ""] of template.matchAll(/\{\{\{?([^{}]*)\}?\}\}/g)) {
    if (/^[~\s]*[!/]/.test(body)) {
      continue; // a comment or a block's closing tag
    }
    const expression = body.replace(/"[^"]*"|'[^']*'/g, " 0 ").replace(/\|[^|]*\|/g, " ");
    // A call's first word is a helper; a lone word is a variable.
    const words = expression
      .replace(/\(\s*[\w-]+/g, " ")
      .split(/[\s)~]+/)
      .filter((word) => word !== "");
    const isCall = words.length > 1 || /[(]/.test(expression);
    for (const word of isCall ? words.slice(1) : words) {
      const name = /^(?:[&^]|[\w-]+=|\.\.\/|\.\/|this[./])*([A-Za-z_]\w*)/.exec(word)?.[1];
      if (name !== undefined && !word.startsWith("#") && !NOT_VARIABLES.has(name)) {
        names.add(name);
      }
    }
  }
  return [...names];
}
