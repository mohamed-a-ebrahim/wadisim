import { describe, expect, it } from 'vitest';
import { CasesError, blockList, readCases, runOrder } from './frame-cases.mjs';

const base = {
  what: 'a test block',
  page: 'http://localhost:5180/',
  canvas: { width: 1280, height: 720 },
  rounds: 2,
  leftOutSeconds: 3,
  seconds: 6,
  warmUpSeconds: 3000,
  cases: [
    { name: 'a', query: { site: 's' }, steps: 15 },
    { name: 'b', query: { site: 's' }, steps: 0 },
  ],
};

describe('the cases of a frame block', () => {
  it('runs the cases interleaved, A B A B', () => {
    const spec = readCases(base);
    expect(runOrder(spec.cases, spec.rounds).map((run) => `${run.case.name}${run.round}`)).toEqual(['a1', 'b1', 'a2', 'b2']);
    expect(blockList(spec)).toHaveLength(4);
    expect(blockList(spec)[1]).toContain('held still');
  });

  it('refuses what it does not know, and a field out of place', () => {
    expect(() => readCases({ ...base, extra: 1 })).toThrow(CasesError);
    expect(() => readCases({ ...base, cases: [{ name: 'a', query: {}, steps: 1, colour: 'red' }] })).toThrow(/unknown field "colour"/);
    expect(() => readCases({ ...base, cases: [{ name: 'a', query: {}, water: 'second' }] })).toThrow(/goes in the query/);
  });

  it('refuses two cases of one name, a case with no query, and rounds that are not whole', () => {
    expect(() => readCases({ ...base, cases: [base.cases[0], base.cases[0]] })).toThrow(/two cases/);
    expect(() => readCases({ ...base, cases: [{ name: 'a', steps: 1 }] })).toThrow(/has a "query"/);
    expect(() => readCases({ ...base, rounds: 1.5 })).toThrow(/rounds/);
    expect(() => readCases({ ...base, seconds: 0 })).toThrow(/seconds/);
  });

  it('holds the flood still on a shared page', () => {
    const shared = { ...base, shared: { query: { site: 's' } }, cases: [{ name: 'a', water: 'first' }, { name: 'b', water: 'second', waterWithout: ['far'] }] };
    const spec = readCases(shared);
    expect(spec.cases.map((entry) => [entry.query, entry.steps, entry.waterWithout])).toEqual([
      [null, 0, []],
      [null, 0, ['far']],
    ]);
    expect(() => readCases({ ...shared, cases: [{ name: 'a', steps: 15 }] })).toThrow(/held still/);
    expect(() => readCases({ ...shared, cases: [{ name: 'a', query: {} }] })).toThrow(/no query/);
  });
});
