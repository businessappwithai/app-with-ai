/**
 * Bootstrap Apache AGE knowledge graph and sync all schema/config data.
 *
 * Run with: bun scripts/sync-knowledge-graph.ts
 */

import { initGraph } from "@/lib/graph/graph-init";
import { syncKnowledgeGraph } from "@/lib/graph/sync";
import { cypher, cypherWrite, GRAPH_NAME } from "@/lib/graph/client";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The protocol a language model reads to write or change a model: the controller
// (llms.txt) and the chunks it names, kept once in website/llmtext at the
// repository root. The reporting platform has no copy of its own.
const LLMTEXT_DIR = join(import.meta.dir, "../../website/llmtext");

interface LLMSection {
  id: string;
  title: string;
  body: string;
}

function splitSections(file: string, content: string): LLMSection[] {
  const prefix = file.replace(/\.txt$/, "");
  const sections: LLMSection[] = [];
  const sectionRe = /^#{1,3}\s+(.+)$/gm;
  let lastIndex = 0;
  let lastTitle: string | null = null;
  const push = (title: string, body: string) => {
    if (body.length > 20) {
      sections.push({ id: `${prefix}-s${sections.length}`, title, body: body.slice(0, 3000) });
    }
  };

  for (const match of content.matchAll(sectionRe)) {
    const index = match.index ?? 0;
    if (lastTitle !== null && index > lastIndex) {
      push(lastTitle, content.slice(lastIndex, index).trim());
    }
    lastTitle = (match[1] ?? "").trim();
    lastIndex = index + match[0].length;
  }
  if (lastTitle !== null) push(lastTitle, content.slice(lastIndex).trim());
  if (sections.length === 0) {
    sections.push({ id: `${prefix}-full`, title: file, body: content.slice(0, 4000) });
  }
  return sections;
}

export function readLLMText(dir: string = LLMTEXT_DIR): LLMSection[] {
  if (!existsSync(join(dir, "llms.txt"))) return [];
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".txt"))
    .sort((a, b) => (a === "llms.txt" ? -1 : b === "llms.txt" ? 1 : a.localeCompare(b)));
  return files.flatMap((file) => splitSections(file, readFileSync(join(dir, file), "utf-8")));
}

async function importLLMText(): Promise<void> {
  const sections = readLLMText();
  if (sections.length === 0) {
    console.warn(`[llmtext] ${join(LLMTEXT_DIR, "llms.txt")} not found, skipping`);
    return;
  }

  console.log(`[llmtext] Importing ${sections.length} section(s) into knowledge graph…`);

  for (const sec of sections) {
    await cypherWrite(
      `MERGE (n:LLMKnowledge {section_id: $id})
       SET n.title = $title, n.body = $body, n.source = 'llmtext'`,
      { id: sec.id, title: sec.title, body: sec.body }
    );
  }

  console.log("[llmtext] LLMKnowledge nodes upserted.");
}

async function main() {
  console.log("=== Knowledge Graph Bootstrap ===");
  console.log(`Graph database: ${process.env.GRAPH_DATABASE_URL ?? "(default)"}`);

  try {
    await initGraph();
    console.log("[✓] Graph initialized");
  } catch (err) {
    console.error("[✗] Graph init failed:", err);
    process.exit(1);
  }

  try {
    await syncKnowledgeGraph();
    console.log("[✓] Schema + config synced");
  } catch (err) {
    console.error("[✗] Schema sync failed:", err);
  }

  try {
    await importLLMText();
    console.log("[✓] LLMText imported");
  } catch (err) {
    console.error("[✗] LLMText import failed:", err);
  }

  // Print summary
  try {
    const dsCount = await cypher(`MATCH (n:DataSource) RETURN count(n) AS c`, {}, ["c"]);
    const tableCount = await cypher(`MATCH (n:Table) RETURN count(n) AS c`, {}, ["c"]);
    const colCount = await cypher(`MATCH (n:Column) RETURN count(n) AS c`, {}, ["c"]);
    const docCount = await cypher(`MATCH (n:LLMKnowledge) RETURN count(n) AS c`, {}, ["c"]);

    const parse = (rows: { c?: unknown }[]) => {
      const raw = rows[0]?.c;
      if (typeof raw === "string") {
        try {
          return JSON.parse(raw);
        } catch {
          return raw;
        }
      }
      return raw ?? 0;
    };

    console.log("\n=== Knowledge Graph Summary ===");
    console.log(`  DataSource nodes : ${parse(dsCount as never)}`);
    console.log(`  Table nodes      : ${parse(tableCount as never)}`);
    console.log(`  Column nodes     : ${parse(colCount as never)}`);
    console.log(`  LLMKnowledge docs: ${parse(docCount as never)}`);
    console.log(`  Graph name       : ${GRAPH_NAME}`);
  } catch (err) {
    console.warn("[summary] Could not fetch counts:", err);
  }

  process.exit(0);
}

if (import.meta.main) main();
