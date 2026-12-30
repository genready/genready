import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import {
  readSidebarWidth,
  saveSidebarWidth,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  SIDEBAR_WIDTH,
  sidebarWidth,
  WIDEST_SIDEBAR_CSS,
  widestSidebar,
} from '@/lib/sidebar-width';

const KEY_STEP = 16;

/**
 * The place of the sidebar on a desktop. Its right edge moves with the pointer
 * and with the arrow keys. A double click sets the first width again.
 */
export function ResizableSidebar({ children }: { children: ReactNode }) {
  const [wanted, setWanted] = useState(readSidebarWidth);
  const width = sidebarWidth(wanted, window.innerWidth);

  function resize(to: number) {
    const next = sidebarWidth(to, window.innerWidth);
    setWanted(next);
    saveSidebarWidth(next);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    // The sidebar starts at the left edge of the window.
    if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event.clientX);
  }

  function onKeyDown(event: KeyboardEvent) {
    const target = {
      ArrowLeft: width - KEY_STEP,
      ArrowRight: width + KEY_STEP,
      Home: SIDEBAR_MIN,
      End: SIDEBAR_MAX,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    resize(target);
  }

  return (
    <div
      className="relative shrink-0 border-r border-slate-200"
      style={{ width: wanted, minWidth: SIDEBAR_MIN, maxWidth: WIDEST_SIDEBAR_CSS }}
    >
      {children}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Width of the menu"
        aria-valuenow={width}
        aria-valuemin={SIDEBAR_MIN}
        aria-valuemax={widestSidebar(window.innerWidth)}
        tabIndex={0}
        title="Drag to change the width. Double-click to reset it."
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
        onDoubleClick={() => resize(SIDEBAR_WIDTH)}
        className="group absolute inset-y-0 -right-1.5 z-10 flex w-3 cursor-col-resize touch-none select-none items-center justify-center focus-visible:outline-none"
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-0 w-0.5 bg-link opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100"
        />
        {/* The grip shows that the edge moves, also before the pointer is on it. */}
        <span
          aria-hidden="true"
          className="relative h-8 w-1 rounded-full bg-slate-400 group-hover:bg-link group-focus-visible:bg-link group-active:bg-link"
        />
      </div>
    </div>
  );
}
