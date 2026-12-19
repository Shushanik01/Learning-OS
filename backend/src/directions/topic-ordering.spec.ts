import { insertAt, renumberChanges } from './topic-ordering.js';

const siblings = (...ids: string[]) => ids.map((id, sortOrder) => ({ id, sortOrder }));

describe('insertAt', () => {
  it('inserts at the requested position', () => {
    expect(insertAt(siblings('a', 'b', 'c'), 'x', 1)).toEqual({
      ids: ['a', 'x', 'b', 'c'],
      index: 1,
    });
  });

  it('clamps a position past the end to "last"', () => {
    expect(insertAt(siblings('a', 'b'), 'x', 99)).toEqual({ ids: ['a', 'b', 'x'], index: 2 });
  });

  it('works for an empty list and for position 0', () => {
    expect(insertAt([], 'x', 5)).toEqual({ ids: ['x'], index: 0 });
    expect(insertAt(siblings('a'), 'x', 0)).toEqual({ ids: ['x', 'a'], index: 0 });
  });
});

describe('renumberChanges', () => {
  it('returns only the rows whose sortOrder is wrong', () => {
    const current = new Map([['a', 0], ['b', 1], ['c', 5]]);
    expect(renumberChanges(['a', 'b', 'c'], current)).toEqual([{ id: 'c', sortOrder: 2 }]);
  });

  it('closes gaps and reports a row that is not in the map', () => {
    const current = new Map([['a', 0], ['c', 4]]);
    expect(renumberChanges(['a', 'x', 'c'], current)).toEqual([
      { id: 'x', sortOrder: 1 },
      { id: 'c', sortOrder: 2 },
    ]);
  });

  it('returns nothing for a list that is already 0..n-1', () => {
    expect(renumberChanges(['a', 'b'], new Map([['a', 0], ['b', 1]]))).toEqual([]);
  });
});
