/** What Claude Code's Workflow tool puts in scope of a script. */

interface AgentOptions {
  label?: string;
  phase?: string;
  model?: "sonnet" | "opus" | "haiku";
  effort?: "low" | "medium" | "high";
  schema: object;
}

/** Resolves to null when the agent was skipped or failed for good. */
declare function agent<T>(prompt: string, options: AgentOptions): Promise<T | null>;
/** A task that throws yields null. */
declare function parallel<T>(tasks: (() => Promise<T>)[]): Promise<(T | null)[]>;
/** Runs each item through both stages on its own; a stage that throws yields null for its item. */
declare function pipeline<Item, Mid, Out>(
  items: Item[],
  first: (item: Item, original: Item, index: number) => Promise<Mid>,
  second: (value: Mid, original: Item, index: number) => Promise<Out>,
): Promise<(Out | null)[]>;
declare function phase(title: string): void;
declare function log(message: string): void;
