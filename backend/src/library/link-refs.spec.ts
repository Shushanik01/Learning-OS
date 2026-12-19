import { linkCreates, linkReplaces } from './link-writes.js';
import { mergeDirectionIds, sortTagRefs, toLinkRefs } from './link-refs.js';

describe('mergeDirectionIds (union rule)', () => {
  it('adds the directions of the topics to the requested ones', () => {
    expect(mergeDirectionIds(['d1'], ['d2'])).toEqual(['d1', 'd2']);
  });

  it('removes duplicates and keeps the first occurrence order', () => {
    expect(mergeDirectionIds(['d1', 'd2'], ['d2', 'd2', 'd3', 'd1'])).toEqual(['d1', 'd2', 'd3']);
  });

  it('works with nothing requested and with no topics', () => {
    expect(mergeDirectionIds([], ['d1'])).toEqual(['d1']);
    expect(mergeDirectionIds(['d1'], [])).toEqual(['d1']);
    expect(mergeDirectionIds([], [])).toEqual([]);
  });
});

describe('sortTagRefs', () => {
  it('orders by lower-case name, not by code point', () => {
    const tags = [
      { id: '1', name: 'banana', color: null },
      { id: '2', name: 'Apple', color: null },
      { id: '3', name: 'cherry', color: null },
      { id: '4', name: 'Banana2', color: null },
    ];
    expect(sortTagRefs(tags).map((tag) => tag.name)).toEqual(['Apple', 'banana', 'Banana2', 'cherry']);
  });

  it('does not change the input array', () => {
    const tags = [
      { id: '1', name: 'b' },
      { id: '2', name: 'a' },
    ];
    sortTagRefs(tags);
    expect(tags.map((tag) => tag.id)).toEqual(['1', '2']);
  });
});

describe('toLinkRefs', () => {
  it('flattens link rows and keeps null colours and slugs', () => {
    const refs = toLinkRefs({
      directions: [{ direction: { id: 'd', name: 'Dir', slug: null, color: null } }],
      topics: [{ topic: { id: 't', name: 'Topic', directionId: 'd' } }],
      tags: [
        { tag: { id: 'b', name: 'beta', color: '#112233' } },
        { tag: { id: 'a', name: 'Alpha', color: null } },
      ],
    });
    expect(refs).toEqual({
      directions: [{ id: 'd', name: 'Dir', slug: null, color: null }],
      topics: [{ id: 't', name: 'Topic', directionId: 'd' }],
      tags: [
        { id: 'a', name: 'Alpha', color: null },
        { id: 'b', name: 'beta', color: '#112233' },
      ],
    });
  });
});

describe('link writes', () => {
  it('create: writes only the sets that exist', () => {
    expect(linkCreates({})).toEqual({});
    expect(linkCreates({ tagIds: ['t1'] })).toEqual({
      tags: { createMany: { data: [{ tagId: 't1' }] } },
    });
  });

  it('replace: a present set is made equal to the ids, an absent set is left alone', () => {
    const writes = linkReplaces({ topicIds: ['a', 'b'] });
    expect(Object.keys(writes)).toEqual(['topics']);
    expect(writes.topics).toEqual({
      deleteMany: { topicId: { notIn: ['a', 'b'] } },
      createMany: { data: [{ topicId: 'a' }, { topicId: 'b' }], skipDuplicates: true },
    });
  });

  it('replace: an empty array clears the set', () => {
    expect(linkReplaces({ tagIds: [] }).tags?.deleteMany).toEqual({ tagId: { notIn: [] } });
  });
});
