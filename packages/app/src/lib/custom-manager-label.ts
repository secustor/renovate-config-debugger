// Roadmap 093: the discovery walk labels a custom manager's rows `custom.<type>`
// (engine `customManagerName`).
export function isCustomManagerLabel(manager: string): boolean {
  return manager.startsWith("custom.");
}

export function customManagerLabel(type: string): string {
  return `custom.${type}`;
}
