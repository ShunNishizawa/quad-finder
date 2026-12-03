import { beforeEach, expect, it, vi } from 'vitest';
import { activeTab, useStore } from './store';
import { DEFAULT_COLUMN_WIDTHS } from './columns';

const localStorage = vi.hoisted(() => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  vi.stubGlobal('window', { localStorage: storage });
  return storage;
});

beforeEach(()=>useStore.setState(useStore.getInitialState(),true));
it('navigate back forward',()=>{const s=useStore.getState(); s.navigate(0,'/a'); s.navigate(0,'/b'); s.back(0); expect(activeTab(useStore.getState().panes[0]).path).toBe('/a'); s.forward(0); expect(activeTab(useStore.getState().panes[0]).path).toBe('/b');});
it('replaces only the current history entry',()=>{const s=useStore.getState();s.navigate(0,'/a');s.navigate(0,'/b');s.back(0);const before=activeTab(useStore.getState().panes[0]);s.replacePath(0,'search::q');const after=activeTab(useStore.getState().panes[0]);expect(after.path).toBe('search::q');expect(after.index).toBe(before.index);expect(after.history).toEqual(before.history.map((p,i)=>i===before.index?'search::q':p));});

it('clamps and persists the shared column widths', async () => {
  const { setColumnWidth } = useStore.getState();
  setColumnWidth('name', 40);
  setColumnWidth('modified', 210);
  const widths = { name: 80, modified: 210, size: 72, kind: 120 };
  expect(useStore.getState().columnWidths).toEqual(widths);

  const name = useStore.persist.getOptions().name!;
  const saved = localStorage.getItem(name)!;
  expect(JSON.parse(saved).state.columnWidths).toEqual(widths);
  useStore.setState(useStore.getInitialState(), true);
  localStorage.setItem(name, saved);
  await useStore.persist.rehydrate();
  expect(useStore.getState().columnWidths).toEqual(widths);
});

it('fills in default widths for older and partial persisted workspaces', async () => {
  const name = useStore.persist.getOptions().name!;
  localStorage.setItem(name, JSON.stringify({ version: 1, state: { showHidden: true } }));
  await useStore.persist.rehydrate();
  expect(useStore.getState().showHidden).toBe(true);
  expect(useStore.getState().columnWidths).toEqual(DEFAULT_COLUMN_WIDTHS);

  localStorage.setItem(name, JSON.stringify({ version: 1, state: { columnWidths: { kind: 185 } } }));
  await useStore.persist.rehydrate();
  expect(useStore.getState().columnWidths).toEqual({ ...DEFAULT_COLUMN_WIDTHS, kind: 185 });
});
