import { describe, expect, it } from 'vitest';
import { navKeyAction, mouseButtonAction, createSwipeTracker } from './navInput';
describe('navigation input', () => {
  it.each([['[','back'], [']','forward'], ['ArrowLeft','back'], ['ArrowRight','forward']])('command %s', (key, action) => {
    expect(navKeyAction({key, code:'', metaKey:true, shiftKey:false, altKey:false, ctrlKey:false})).toBe(action);
  });
  it.each([{key:'[',shiftKey:true}, {key:'ArrowLeft',altKey:true}, {key:'[',metaKey:false}, {key:'ArrowRight',ctrlKey:true}])('rejects modifiers %j', patch => {
    expect(navKeyAction(Object.assign({key:'',code:'',metaKey:true,shiftKey:false,altKey:false,ctrlKey:false},patch))).toBeNull();
  });
  it.each([[3,'back'],[4,'forward'],[0,null],[1,null]])('mouse %s', (button, action) => expect(mouseButtonAction(button as number)).toBe(action));
  it('accumulates once, suppresses inertia, then permits forward', () => {
    const s=createSwipeTracker();
    expect(s.feed(-80,0,0)).toBeNull(); expect(s.feed(-50,0,10)).toBe('back');
    expect(s.feed(-200,0,200)).toBeNull(); expect(s.feed(121,0,720)).toBe('forward');
  });
  it('ignores vertical events', () => { const s=createSwipeTracker(); expect(s.feed(-200,300,0)).toBeNull(); expect(s.feed(-100,0,10)).toBeNull(); });
  it('resets at a gap', () => { const s=createSwipeTracker(); s.feed(-100,0,0); expect(s.feed(-30,0,301)).toBeNull(); expect(s.feed(-100,0,302)).toBe('back'); });
  it('resets on reversal', () => { const s=createSwipeTracker(); s.feed(-100,0,0); expect(s.feed(30,0,1)).toBeNull(); expect(s.feed(100,0,2)).toBe('forward'); });
});
