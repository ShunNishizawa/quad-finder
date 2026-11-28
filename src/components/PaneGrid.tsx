import { useEffect, useRef, useState, type ReactNode } from 'react';
import type React from 'react';
import { useStore } from '../lib/store';
import { PaneView } from './Pane';

/** 2分割コンテナ（境界をドラッグでサイズ変更、ダブルクリックで均等に戻す） */
function Split({ dir, id, children }: { dir: 'row' | 'col'; id: string; children: [ReactNode, ReactNode] }) {
  const key = `qf-split:${id}`;
  const [ratio, setRatio] = useState(() => {
    const v = Number(localStorage.getItem(key));
    return v > 0 && v < 1 ? v : 0.5;
  });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(key, String(ratio));
    } catch {
      /* 保存できなくても動作は続ける */
    }
  }, [key, ratio]);

  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const rect = ref.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const r = dir === 'row' ? (ev.clientX - rect.left) / rect.width : (ev.clientY - rect.top) / rect.height;
      setRatio(Math.min(0.85, Math.max(0.15, r)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('resizing', `resizing-${dir}`);
    };
    document.body.classList.add('resizing', `resizing-${dir}`);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div ref={ref} className={`split split-${dir}`}>
      <div className="split-item" style={{ flex: `0 0 ${ratio * 100}%` }}>{children[0]}</div>
      <div className="split-handle" onPointerDown={onPointerDown} onDoubleClick={() => setRatio(0.5)} />
      <div className="split-item" style={{ flex: '1 1 0' }}>{children[1]}</div>
    </div>
  );
}

export function PaneGrid() {
  const layout = useStore((s) => s.layout);
  const P = (i: number) => <PaneView index={i} />;

  switch (layout) {
    case '1':
      return <div className="split">{P(0)}</div>;
    case '2h':
      return <Split dir="row" id="2h">{[P(0), P(1)]}</Split>;
    case '2v':
      return <Split dir="col" id="2v">{[P(0), P(1)]}</Split>;
    case '3':
      return (
        <Split dir="row" id="3a">
          {[P(0), <Split key="r" dir="col" id="3b">{[P(1), P(2)]}</Split>]}
        </Split>
      );
    case '4':
      return (
        <Split dir="col" id="4v">
          {[
            <Split key="t" dir="row" id="4t">{[P(0), P(1)]}</Split>,
            <Split key="b" dir="row" id="4b">{[P(2), P(3)]}</Split>,
          ]}
        </Split>
      );
  }
}
