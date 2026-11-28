import { expect, it } from 'vitest';
import { rowsInBand, marqueeSelect } from './marquee';
it.each([[45,5, [0,1]], [24,48,[1,1]], [20,200,[0,2]], [72,100,null], [-30,10,[0,0]], [-20,-1,null], [24,24,[1,1]]])('band %s..%s', (a,b,want) => expect(rowsInBand(a as number,b as number,24,3)).toEqual(want));
it('empty rows',()=>expect(rowsInBand(0,20,24,0)).toBeNull());
it.each([['replace',['b','c']], ['add',['a','b','c']], ['toggle',['a','c']]])('selection %s', (mode,want)=>expect(marqueeSelect(['a','b','a'],['b','c','c'],mode as 'replace'|'add'|'toggle')).toEqual(want));
