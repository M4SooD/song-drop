import { useCallback, useRef } from 'react';

/**
 * Attaches smooth desktop click-and-drag horizontal scrolling to overflow rails
 * without interfering with normal card clicks.
 */
export function useDragScroll<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const state = useRef({ down: false, startX: 0, scrollLeft: 0, dragged: false });

  const onMouseDown = useCallback((e: React.MouseEvent<T>) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    state.current = {
      down: true,
      startX: e.pageX - el.offsetLeft,
      scrollLeft: el.scrollLeft,
      dragged: false,
    };
  }, []);

  const onMouseMove = useCallback((e: React.MouseEvent<T>) => {
    const el = ref.current;
    if (!el || !state.current.down) return;
    const x = e.pageX - el.offsetLeft;
    const walk = x - state.current.startX;
    if (Math.abs(walk) > 6) {
      state.current.dragged = true;
      e.preventDefault();
      el.scrollLeft = state.current.scrollLeft - walk;
    }
  }, []);

  const endDrag = useCallback(() => {
    state.current.down = false;
  }, []);

  const onClickCapture = useCallback((e: React.MouseEvent<T>) => {
    if (state.current.dragged) {
      e.stopPropagation();
      e.preventDefault();
      state.current.dragged = false;
    }
  }, []);

  return {
    ref,
    dragHandlers: {
      onMouseDown,
      onMouseMove,
      onMouseUp: endDrag,
      onMouseLeave: endDrag,
      onClickCapture,
    },
  };
}
