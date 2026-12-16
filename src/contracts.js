// @ts-check
/** @typedef {{title:string, content:string, date?:string|null, url?:string|null, categories?:Array<string|number>, tags?:Array<string|number>}} NormalizedPost */
/** @typedef {{language?:"en"|"zh-TW"|"auto",mode?:"parser"|"ai",slug?:string,name?:string,sourceTypes?:string[]}} GenerationOptions */
/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** @param {unknown} value */
function taxonomy(value) {
  return value === undefined || (Array.isArray(value) && value.length <= 1000 &&
    value.every(x => typeof x === "string" || (typeof x === "number" && Number.isFinite(x))));
}
/** @param {unknown} value @returns {value is NormalizedPost} */
export function isNormalizedPost(value) {
  return isRecord(value) && typeof value.title === "string" &&
    typeof value.content === "string" && value.content.trim().length > 0 &&
    (value.date == null || (typeof value.date === "string" && Number.isFinite(Date.parse(value.date)))) &&
    (value.url == null || typeof value.url === "string") && taxonomy(value.categories) && taxonomy(value.tags);
}
/** @param {unknown} value @returns {value is NormalizedPost[]} */
export function isCorpus(value) {
  return Array.isArray(value) && value.length <= 10000 && value.every(isNormalizedPost);
}
/** @param {unknown} value @returns {value is GenerationOptions} */
export function isGenerationOptions(value) {
  return isRecord(value) &&
    (value.language === undefined || ["en","zh-TW","auto"].includes(String(value.language)) && typeof value.language === "string") &&
    (value.mode === undefined || value.mode === "parser" || value.mode === "ai") &&
    (value.slug === undefined || typeof value.slug === "string") &&
    (value.name === undefined || typeof value.name === "string") &&
    (value.sourceTypes === undefined || Array.isArray(value.sourceTypes) && value.sourceTypes.every(x => typeof x === "string"));
}
/** @param {unknown} value @param {number} count @returns {value is {topicIndices:number[]}} */
export function isTopicSelection(value, count) {
  return isRecord(value) && Object.keys(value).length === 1 && Array.isArray(value.topicIndices) &&
    value.topicIndices.length <= Math.min(count, 12) &&
    new Set(value.topicIndices).size === value.topicIndices.length &&
    value.topicIndices.every(x => Number.isInteger(x) && x >= 0 && x < count);
}
