import { getCollection, type CollectionEntry } from "astro:content";
import { BASE_PATH } from "@/site.config";

export type NoteEntry = CollectionEntry<"posts">;
export type ProjectEntry = CollectionEntry<"projects">;

export async function getPublishedNotes(): Promise<NoteEntry[]> {
  const notes = await getCollection("posts", ({ data }) => !data.draft);
  return notes.sort(
    (a, b) => b.data.pubDatetime.valueOf() - a.data.pubDatetime.valueOf()
  );
}

export async function getPublishedProjects(): Promise<ProjectEntry[]> {
  const projects = await getCollection("projects", ({ data }) => !data.draft);
  return projects.sort(
    (a, b) => b.data.pubDatetime.valueOf() - a.data.pubDatetime.valueOf()
  );
}

export const noteUrl = (id: string) => `${BASE_PATH}/notes/${id}/`;
export const projectUrl = (id: string) => `${BASE_PATH}/projects/${id}/`;

const wikilinkTargets = (body: string | undefined): string[] => {
  if (!body) return [];
  return [...body.matchAll(/\[\[([^\]|]+?)(?:\|[^\]]+?)?\]\]/g)].map(match =>
    match[1].trim().toLowerCase().replace(/\s+/g, "-")
  );
};

export function getBacklinks(
  notes: NoteEntry[],
  targetId: string
): NoteEntry[] {
  const target = targetId.toLowerCase();
  return notes.filter(note => wikilinkTargets(note.body).includes(target));
}

/** Explicit relations first, then shared tags, then reverse wikilinks. */
export function getRelatedNotes(
  note: NoteEntry,
  notes: NoteEntry[],
  limit = 4
): NoteEntry[] {
  const candidates = new Map<string, { entry: NoteEntry; score: number }>();
  const add = (entry: NoteEntry, score: number) => {
    if (entry.id === note.id) return;
    const existing = candidates.get(entry.id);
    candidates.set(entry.id, {
      entry,
      score: (existing?.score ?? 0) + score,
    });
  };

  note.data.related.forEach(id =>
    notes
      .filter(candidate => candidate.id === id)
      .forEach(entry => add(entry, 8))
  );

  notes.forEach(candidate => {
    const shared = candidate.data.tags.filter(tag =>
      note.data.tags.includes(tag)
    ).length;
    if (shared > 0) add(candidate, shared * 2);
  });

  getBacklinks(notes, note.id).forEach(entry => add(entry, 5));

  return [...candidates.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.entry.data.pubDatetime.valueOf() - a.entry.data.pubDatetime.valueOf()
    )
    .slice(0, limit)
    .map(item => item.entry);
}

export function getNotesByTag(notes: NoteEntry[], tag: string): NoteEntry[] {
  return notes.filter(note => note.data.tags.includes(tag));
}

export interface CanvasNodeData {
  id: string;
  title: string;
  kind: "seed" | "note" | "evergreen";
  tags: string[];
  description: string;
}
export interface CanvasEdgeData {
  source: string;
  target: string;
  kind: "wikilink" | "related" | "tag";
}

/**
 * Build the canvas graph from genuine content relationships only:
 * - wikilink references inside a note body
 * - explicit `related` frontmatter
 * - shared tags (thematic proximity), capped to avoid a hairball
 */
export function getCanvasGraph(notes: NoteEntry[]): {
  nodes: CanvasNodeData[];
  edges: CanvasEdgeData[];
} {
  const nodes: CanvasNodeData[] = notes.map(note => ({
    id: note.id,
    title: note.data.title,
    kind: note.data.kind,
    tags: note.data.tags,
    description: note.data.description,
  }));
  const ids = new Set(notes.map(n => n.id));
  const seen = new Set<string>();
  const edges: CanvasEdgeData[] = [];
  const add = (a: string, b: string, kind: CanvasEdgeData["kind"]) => {
    if (!ids.has(a) || !ids.has(b) || a === b) return;
    const key = [a, b].sort().join("|") + ":" + kind;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ source: a, target: b, kind });
  };

  notes.forEach(note => {
    wikilinkTargets(note.body).forEach(target =>
      add(note.id, target, "wikilink")
    );
    note.data.related.forEach(target => add(note.id, target, "related"));
  });

  // Shared tags: only connect pairs with 2+ tags in common, and cap degree.
  const degree = new Map<string, number>();
  notes.forEach((a, i) => {
    notes.slice(i + 1).forEach(b => {
      const shared = a.data.tags.filter(t => b.data.tags.includes(t)).length;
      if (
        shared >= 2 &&
        (degree.get(a.id) ?? 0) < 4 &&
        (degree.get(b.id) ?? 0) < 4
      ) {
        add(a.id, b.id, "tag");
        degree.set(a.id, (degree.get(a.id) ?? 0) + 1);
        degree.set(b.id, (degree.get(b.id) ?? 0) + 1);
      }
    });
  });

  return { nodes, edges };
}
