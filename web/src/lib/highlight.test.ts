import { expect, test } from 'vitest';
import { splitHighlight } from './highlight';

test('marks every case-insensitive match and never throws on metacharacters', () => {
  expect(splitHighlight('a+b A+B', 'a+b')).toEqual([
    { text: 'a+b', match: true },
    { text: ' ', match: false },
    { text: 'A+B', match: true },
  ]);
  expect(() => splitHighlight('Fix C++ (beta)', '(')).not.toThrow();
  expect(splitHighlight('Fix C++ (beta)', 'c++ (')).toEqual([
    { text: 'Fix ', match: false },
    { text: 'C++ (', match: true },
    { text: 'beta)', match: false },
  ]);
});

test('an empty or whitespace query returns the text unmarked', () => {
  expect(splitHighlight('Hello', '')).toEqual([{ text: 'Hello', match: false }]);
  expect(splitHighlight('Hello', '   ')).toEqual([{ text: 'Hello', match: false }]);
});

test('the query is trimmed like the filter', () => {
  expect(splitHighlight('Fix login', ' login ')).toEqual([
    { text: 'Fix ', match: false },
    { text: 'login', match: true },
  ]);
});
