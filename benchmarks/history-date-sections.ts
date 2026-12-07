import assert from "node:assert/strict";
import { createDateSectionClassifier } from "../paseo/packages/app/src/components/agent-list-date-sections.ts";

const count = Number(process.argv[2] ?? 1_000_000);
assert(Number.isSafeInteger(count) && count > 0);
const now = new Date(2026, 10, 3, 15);
const dates = Array.from({ length: 1024 }, (_, i) => new Date(2026, 10, 3 - (i % 40), i % 24));
const dayMs = 86_400_000;

function previous(date: Date, reference = now) {
  const today = new Date(
    reference.getFullYear(),
    reference.getMonth(),
    reference.getDate(),
  ).getTime();
  const yesterday = new Date(today - dayMs);
  const activity = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  if (activity >= today) return "today";
  if (activity >= yesterday.getTime()) return "yesterday";
  const days = Math.floor((today - activity) / dayMs);
  if (days <= 7) return "thisWeek";
  if (days <= 30) return "thisMonth";
  return "older";
}

for (let day = 1; day <= 365; day++) {
  const reference = new Date(2026, 0, day, 15);
  const classify = createDateSectionClassifier(reference);
  for (let age = 0; age <= 35; age++) {
    const date = new Date(2026, 0, day - age, 23);
    assert.equal(classify(date), previous(date, reference));
  }
}

const current = createDateSectionClassifier(now);
for (const date of dates) assert.equal(current(date), previous(date));

const results = [];
for (const [name, classify] of [
  ["before", previous],
  ["after", current],
] as const) {
  const sections = { today: 0, yesterday: 0, thisWeek: 0, thisMonth: 0, older: 0 };
  const start = performance.now();
  for (let i = 0; i < count; i++) {
    sections[classify(dates[i % dates.length]!)]++;
  }
  results.push(sections);
  console.log(JSON.stringify({ name, count, sections, wallMs: performance.now() - start }));
}
assert.deepEqual(results[0], results[1]);
