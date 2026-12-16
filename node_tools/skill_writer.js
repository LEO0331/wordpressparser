import { pathToFileURL } from "node:url";
import { readFullProfile, saveProfile, toSlug } from "../src/profile_store.js";
import { buildSkillMarkdown } from "../src/skill_template.js";
export async function assembleSkillFromProfile(input) {
  const slug = toSlug(input);
  const profile = await readFullProfile(slug);
  const meta = profile.meta;
  const skillMarkdown = buildSkillMarkdown({
    slug, name: meta.name || slug, language: meta.language || "en",
    knowledgeType: "WordPress knowledge profile", primaryTopics: (meta.knowledge_topics || []).slice(0, 3),
    optionalIdentity: "", descriptionParts: [meta.name || slug, meta.knowledge_topics?.[0] || "general knowledge", meta.tags?.tone?.[0] || "balanced"],
    knowledgeMarkdown: profile.knowledgeMarkdown, personaMarkdown: profile.personaMarkdown
  });
  return saveProfile({ ...profile, skillMarkdown }, { expectedRevision: profile.revisionId });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) { console.error("Usage: skill_writer.js <slug>"); process.exitCode = 1; }
  else assembleSkillFromProfile(process.argv[2]).then(result => console.log(JSON.stringify(result)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
