import { useLayoutEffect, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { VirtualItem } from '@tanstack/react-virtual';
import { ICON_CELL_SIZE } from '../lib/iconGrid';

export function useIconColumns(scrollRef: RefObject<HTMLDivElement | null>, enabled: boolean) {
  const [columns, setColumns] = useState(1);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!enabled || !scroll) return;
    const update = () => setColumns(Math.max(1, Math.floor(scroll.clientWidth / ICON_CELL_SIZE)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [enabled, scrollRef]);
  return columns;
}

interface Props {
  columns: number;
  count: number;
  virtualRows: VirtualItem[];
  renderCell: (index: number) => ReactNode;
}

export function IconGrid({ columns, count, virtualRows, renderCell }: Props) {
  return virtualRows.map((row) => {
    const start = row.index * columns;
    return (
      <div
        key={row.key}
        className="icon-grid-row"
        style={{ transform: `translateY(${row.start}px)`, height: row.size, gridTemplateColumns: `repeat(${columns}, ${ICON_CELL_SIZE}px)` }}
      >
        {Array.from({ length: Math.min(columns, count - start) }, (_, offset) => renderCell(start + offset))}
      </div>
    );
  });
}
