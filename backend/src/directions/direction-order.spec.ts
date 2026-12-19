import { compareDirections } from './direction-order.js';
import { FIXED_DIRECTIONS } from './fixed-directions.js';

const fixed = (slug: string, name: string) => ({ id: slug, slug, name });
const custom = (name: string) => ({ id: name, slug: null, name });

describe('compareDirections', () => {
  it('puts fixed directions first, in FIXED_DIRECTIONS order, then the rest by name', () => {
    const shuffled = [
      custom('Zoology'),
      fixed('mathematics', 'Mathematics'),
      custom('Art'),
      fixed('software-engineering', 'Software Engineering'),
      fixed('cloud-devops', 'Cloud & DevOps'),
    ];

    expect(shuffled.sort(compareDirections).map((d) => d.name)).toEqual([
      'Software Engineering',
      'Cloud & DevOps',
      'Mathematics',
      'Art',
      'Zoology',
    ]);
  });

  it('keeps the table order for all eight fixed directions', () => {
    const reversed = FIXED_DIRECTIONS.map((d) => fixed(d.slug, d.name)).reverse();
    expect(reversed.sort(compareDirections).map((d) => d.slug)).toEqual(
      FIXED_DIRECTIONS.map((d) => d.slug),
    );
  });
});
