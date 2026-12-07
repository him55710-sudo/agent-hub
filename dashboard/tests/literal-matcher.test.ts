import test from 'node:test';
import assert from 'node:assert/strict';
import { includesAnyLiteral } from '../src/lib/literal-matcher.ts';

test('literal matches preserve substring semantics, escapes, Unicode and empty inputs', () => {
  for (const ids of [[], [''], ['a.b', '[draft]', 'a+b', 'x\\y', '승인', 'a|b', '$end', '(id)', '^z', '?'],
    Array.from({length:700}, (_, i) => `request-${i}-end`)]) {
    const match = includesAnyLiteral(ids);
    for (const text of ['', 'no match', 'axb', ...ids.flatMap(id => [id, `prefix${id}suffix`, id.slice(1)])]) {
      assert.equal(match(text), ids.some(id => text.includes(id)), JSON.stringify({ids:ids.length,text}));
      assert.equal(match(text), ids.some(id => text.includes(id)), 'matching is reusable without regex cursor state');
    }
  }
});
