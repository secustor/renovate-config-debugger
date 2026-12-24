/** Renders a stream-json trace as readable text, with long tool results shortened. */

interface Block {
  type: string;
  text?: string;
  name?: string;
  input?: unknown;
  is_error?: boolean;
  content?: string | { text?: string }[];
}

interface TraceLine {
  type: string;
  result?: unknown;
  message?: { content?: string | Block[] };
}

const MAX_TEXT = 3000;
const MAX_INPUT = 1500;
/** Edits carry the config under review, so they get more room. */
const MAX_EDIT = 6000;
const MAX_RESULT = 1200;

function renderBlock(block: Block, fromAssistant: boolean): string | undefined {
  switch (block.type) {
    case "text":
      return fromAssistant ? `ASSISTANT: ${(block.text ?? "").slice(0, MAX_TEXT)}` : undefined;
    case "tool_use": {
      const isEdit = block.name === "Write" || block.name === "Edit";
      const input = JSON.stringify(block.input).slice(0, isEdit ? MAX_EDIT : MAX_INPUT);
      return `CALL ${block.name}: ${input}`;
    }
    case "tool_result": {
      const { content } = block;
      const text = Array.isArray(content)
        ? content.map((part) => part.text ?? "").join("\n")
        : (content ?? "");
      return `${block.is_error ? "ERROR " : ""}RESULT: ${text.slice(0, MAX_RESULT)}`;
    }
    default:
      return undefined;
  }
}

export function renderTranscript(trace: string): string {
  const parts: string[] = [];
  let reply = "";
  for (const line of trace.split("\n").filter(Boolean)) {
    const entry = JSON.parse(line) as TraceLine;
    if (entry.type === "result" && typeof entry.result === "string") {
      reply = entry.result;
    }
    const content = entry.message?.content;
    if (Array.isArray(content)) {
      parts.push(
        ...content.flatMap((block) => renderBlock(block, entry.type === "assistant") ?? []),
      );
    }
  }
  return `${parts.join("\n\n")}\n\n## FINAL REPLY\n${reply}\n`;
}
