import { beforeEach, expect, it } from 'vitest';
import { activeTab, useStore } from './store';
beforeEach(()=>useStore.setState(useStore.getInitialState(),true));
it('navigate back forward',()=>{const s=useStore.getState(); s.navigate(0,'/a'); s.navigate(0,'/b'); s.back(0); expect(activeTab(useStore.getState().panes[0]).path).toBe('/a'); s.forward(0); expect(activeTab(useStore.getState().panes[0]).path).toBe('/b');});
it('replaces only the current history entry',()=>{const s=useStore.getState();s.navigate(0,'/a');s.navigate(0,'/b');s.back(0);const before=activeTab(useStore.getState().panes[0]);s.replacePath(0,'search::q');const after=activeTab(useStore.getState().panes[0]);expect(after.path).toBe('search::q');expect(after.index).toBe(before.index);expect(after.history).toEqual(before.history.map((p,i)=>i===before.index?'search::q':p));});
