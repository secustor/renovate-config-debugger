/** Turns GitHub discussions into text files and size-balanced reading batches. Pure: no I/O. */

interface Author {
  author: { login: string } | null;
  authorAssociation: string;
  createdAt: string;
  body: string;
}

interface Comment extends Author {
  id: string;
  replies: { nodes: Author[] };
}

export interface Discussion {
  number: number;
  title: string;
  url: string;
  createdAt: string;
  closed: boolean;
  isAnswered: boolean | null;
  body: string;
  author: { login: string } | null;
  category: { name: string };
  labels: { nodes: { name: string }[] };
  answer: { id: string } | null;
  comments: { totalCount: number; nodes: Comment[] };
}

const heading = (kind: string, entry: Author, note = ""): string =>
  `${kind} ${entry.author?.login ?? "ghost"} [${entry.authorAssociation}] ${entry.createdAt.slice(0, 10)}${note}`;

export function renderDiscussion(discussion: Discussion): string {
  const { answer, comments } = discussion;
  const parts = [
    `# #${discussion.number} ${discussion.title}`,
    `url: ${discussion.url}`,
    `category: ${discussion.category.name} | created: ${discussion.createdAt.slice(0, 10)} | author: ${discussion.author?.login ?? "ghost"} | closed: ${discussion.closed} | answered: ${discussion.isAnswered ?? false}`,
    `labels: ${discussion.labels.nodes.map((label) => label.name).join(", ")}`,
    `\n## BODY\n${discussion.body}`,
  ];
  for (const comment of comments.nodes) {
    const accepted = comment.id === answer?.id ? " ***ACCEPTED ANSWER***" : "";
    parts.push(`\n${heading("## COMMENT", comment, accepted)}\n${comment.body}`);
    for (const reply of comment.replies.nodes) {
      parts.push(`\n${heading("### REPLY", reply)}\n${reply.body}`);
    }
  }
  if (comments.totalCount > comments.nodes.length) {
    parts.push(`\n(${comments.totalCount - comments.nodes.length} later comments not fetched)`);
  }
  return parts.join("\n");
}

const MAX_BATCH_CHARS = 120_000;
const MAX_BATCH_ITEMS = 16;
/** Agents skim longer files, so they count only up to here. */
const MAX_ITEM_CHARS = 60_000;

/** First-fit by size, largest first: every item lands in exactly one batch. */
export function toBatches<T extends { size: number }>(items: T[]): T[][] {
  const batches: { size: number; items: T[] }[] = [];
  for (const item of items.toSorted((a, b) => b.size - a.size)) {
    const size = Math.min(item.size, MAX_ITEM_CHARS);
    const open = batches.find(
      (batch) => batch.size + size <= MAX_BATCH_CHARS && batch.items.length < MAX_BATCH_ITEMS,
    );
    if (open) {
      open.size += size;
      open.items.push(item);
    } else {
      batches.push({ size, items: [item] });
    }
  }
  return batches.map((batch) => batch.items);
}
