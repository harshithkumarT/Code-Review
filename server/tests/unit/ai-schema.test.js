import { parseReview, AIOutputError } from '../../src/services/ai/schema.js';

const valid = {
  summary: 'Adds two numbers.',
  score: 82,
  bugs: [{ line: 3, issue: 'Off by one', severity: 'HIGH', suggestion: 'Use <=' }],
  securityIssues: [],
  optimizations: [{ title: 'Cache length', description: '...', impact: 'low' }],
  complexity: { timeComplexity: 'O(n)', spaceComplexity: 'O(1)', cyclomaticComplexity: 'Low' },
  suggestions: ['Add tests'],
  optimizedCode: 'const add = (a, b) => a + b;',
};

describe('parseReview', () => {
  it('accepts a well-formed review and normalises severity case', () => {
    const r = parseReview(JSON.stringify(valid));
    expect(r.score).toBe(82);
    expect(r.bugs[0].severity).toBe('high');
  });

  it('strips a markdown fence around the JSON', () => {
    expect(parseReview('```json\n' + JSON.stringify(valid) + '\n```').summary).toBe('Adds two numbers.');
  });

  it('coerces a string score and clamps it to 0-100', () => {
    expect(parseReview(JSON.stringify({ ...valid, score: '150' })).score).toBe(100);
    expect(parseReview(JSON.stringify({ ...valid, score: -4 })).score).toBe(0);
  });

  it('drops malformed list items instead of rejecting the whole review', () => {
    const r = parseReview(JSON.stringify({ ...valid, bugs: [{ nope: true }, valid.bugs[0], 'junk'] }));
    expect(r.bugs).toHaveLength(1);
  });

  it('defaults missing optional sections', () => {
    const r = parseReview(JSON.stringify({ summary: 'x', score: 50 }));
    expect(r.bugs).toEqual([]);
    expect(r.complexity.timeComplexity).toBe('N/A');
    expect(r.optimizedCode).toBe('');
  });

  it('maps unknown severities to medium', () => {
    const r = parseReview(JSON.stringify({ ...valid, bugs: [{ issue: 'x', severity: 'catastrophic' }] }));
    expect(r.bugs[0].severity).toBe('medium');
  });

  it('rejects output with no summary or no score', () => {
    expect(() => parseReview(JSON.stringify({ score: 10 }))).toThrow(AIOutputError);
    expect(() => parseReview(JSON.stringify({ summary: 'x', score: 'abc' }))).toThrow(AIOutputError);
  });

  it('rejects non-JSON', () => {
    expect(() => parseReview('Sure! Here is your review:')).toThrow(/invalid JSON/);
  });
});
