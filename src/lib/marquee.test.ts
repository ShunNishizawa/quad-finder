import { expect, it } from 'vitest';
import { rowsInBand, marqueeSelect, cellsInRect } from './marquee';
it.each([[45,5, [0,1]], [24,48,[1,1]], [20,200,[0,2]], [72,100,null], [-30,10,[0,0]], [-20,-1,null], [24,24,[1,1]]])('band %s..%s', (a,b,want) => expect(rowsInBand(a as number,b as number,24,3)).toEqual(want));
it('empty rows',()=>expect(rowsInBand(0,20,24,0)).toBeNull());
it.each([['replace',['b','c']], ['add',['a','b','c']], ['toggle',['a','c']]])('selection %s', (mode,want)=>expect(marqueeSelect(['a','b','a'],['b','c','c'],mode as 'replace'|'add'|'toggle')).toEqual(want));

it('finds only cells intersected in both axes, in either drag direction', () => {
  const start = { x: 28, y: 6 }, end = { x: 14, y: 37 };
  expect(cellsInRect(start, end, 10, 20, 4, 12)).toEqual([1, 2, 5, 6]);
  expect(cellsInRect(end, start, 10, 20, 4, 12)).toEqual([1, 2, 5, 6]);
});

it('clips to the grid and skips missing cells in the final row', () => {
  expect(cellsInRect({ x: -10, y: 20 }, { x: 50, y: 60 }, 10, 20, 4, 6)).toEqual([4, 5]);
  expect(cellsInRect({ x: 20, y: 20 }, { x: 40, y: 40 }, 10, 20, 4, 6)).toEqual([]);
});

it('uses cell boundaries and supports a zero-width drag', () => {
  expect(cellsInRect({ x: 10, y: 0 }, { x: 20, y: 20 }, 10, 20, 4, 12)).toEqual([1]);
  expect(cellsInRect({ x: 10, y: 0 }, { x: 10, y: 40 }, 10, 20, 4, 12)).toEqual([1, 5]);
});
