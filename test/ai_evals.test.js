import test from "node:test";
import assert from "node:assert/strict";
import { buildProfileArtifacts } from "../src/generator.js";
import { readFile } from "node:fs/promises";
const cases = JSON.parse(await readFile(new URL("../evals/topic-selection.json", import.meta.url), "utf8"));
test("AI eval: invalid, adversarial or ungrounded model outputs fail closed to parser", async t => {
  const original = global.fetch;
  const old = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic";
  t.after(() => { global.fetch = original; if (old === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = old; });
  const input = { slug: "eval", name: "Eval", items: [{title: "Source", content: "Evidence and analysis", tags: ["evidence"]}], options: {language: "en", mode: "ai"} };
  for (const row of cases) {
    global.fetch = async () => ({ ok: true, json: async () => ({ status: "completed", output_text: row.output }) });
    const result = await buildProfileArtifacts(input);
    assert.equal(result.metadata.aiUsed, row.accept, row.name);
    assert.ok(result.skillMarkdown.includes("## PART A: Knowledge"), row.name);
    assert.ok(!result.skillMarkdown.includes("MALICIOUS_OUTPUT"), row.name);
  }
});
