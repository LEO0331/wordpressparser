import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWordPressData } from "../src/parser.js";
import { isCorpus, isTopicSelection } from "../src/contracts.js";
import { convertWordPressXmlToObsidian } from "../src/xml_bridge.js";
import { nextCounter } from "../src/ai_quota.js";
import { toSlug, assertSafeVersionFilename } from "../src/profile_store.js";

function rng(seed) {
  let state = seed >>> 0;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
}
const seed = Number(process.env.WP_TEST_SEED || 4096);
test("replayable malformed source corpus and path properties", () => {
  const next = rng(seed);
  const values = [null, undefined, false, 12, [], {}, "文字", "<p>abc</p>", "../escape", "invalid-date"];
  for (let i = 0; i < 500; i++) {
    const pick = () => values[next() % values.length];
    const raw = [{ title: pick(), content: pick(), date: pick(), url: pick(), categories: [pick()], tags: pick() }];
    assert.ok(isCorpus(normalizeWordPressData(raw)), "seed " + seed + ", iteration " + i);
    assert.match(toSlug(String(pick()) + String(pick())), /^[a-z0-9_-]{1,60}$/);
    assert.throws(() => assertSafeVersionFilename("../" + i + ".json"));
    assert.equal(isTopicSelection({ topicIndices: [i, i] }, i + 1), false);
  }
});
test("ZIP conversion is byte reproducible and collision-free", () => {
  const item = "<item><title>Same title</title><wp:post_type>post</wp:post_type><wp:post_date>2026-01-01</wp:post_date><wp:post_name>same</wp:post_name><content:encoded>Example</content:encoded></item>";
  const xml = '<rss xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>' + item.repeat(4) + "</channel></rss>";
  const a = convertWordPressXmlToObsidian(xml);
  const b = convertWordPressXmlToObsidian(xml);
  assert.deepEqual(a.zipBuffer, b.zipBuffer);
  const names = new Set();
  for (let offset = 0; a.zipBuffer.readUInt32LE(offset) === 0x04034b50;) {
    const size = a.zipBuffer.readUInt32LE(offset + 18);
    const n = a.zipBuffer.readUInt16LE(offset + 26);
    const extra = a.zipBuffer.readUInt16LE(offset + 28);
    const name = a.zipBuffer.subarray(offset + 30, offset + 30 + n).toString();
    assert.match(name, /^[a-z0-9_-]+\.md$/i);
    assert.ok(!names.has(name));
    names.add(name);
    offset += 30 + n + extra + size;
  }
  assert.equal(names.size, 4);
  assert.throws(() => convertWordPressXmlToObsidian("<!DOCTYPE rss><rss/>"), { code: "invalid_xml" });
});
test("quota never exceeds caps even under deterministic clock rollback", () => {
  const next = rng(seed);
  let counter = {};
  let now = 86400000;
  for (let i = 0; i < 3000; i++) {
    now = Math.max(0, now + (next() % 90000) - 30000);
    const result = nextCounter(counter, now);
    if (result.counter) {
      assert.ok(result.counter.minute >= (counter.minute ?? 0));
      assert.ok(result.counter.day >= (counter.day ?? 0));
      assert.ok(result.counter.minuteCount <= 12);
      assert.ok(result.counter.dayCount <= 200);
      counter = result.counter;
    } else assert.ok(result.retryAfter > 0);
  }
});

// Hit the exact cap deterministically, independently of the random walk.
test("quota rejects the thirteenth request in the same minute", () => {
  let counter = {};
  const now = 86400000;
  for (let i = 0; i < 12; i++) {
    const result = nextCounter(counter, now);
    assert.ok(result.counter);
    counter = result.counter;
  }
  const denied = nextCounter(counter, now);
  assert.equal(denied.counter, undefined);
  assert.ok(denied.retryAfter > 0);
});
