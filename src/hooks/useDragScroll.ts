import { useCallback, useRef } from 'react';

/**
 * Attaches smooth desktop click-and-drag horizontal scrolling to overflow rails
 * without interfering with normal card clicks.
 */
export function useDragScroll<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const state = useRef({ down: false, originLeft: 0, startX: 0, scrollLeft: 0, dragged: false });

  const onMouseDown = useCallback((e: React.MouseEvent<T>) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    const originLeft = el.getBoundingClientRect().left;
    state.current = {
      down: true,
      originLeft,
      startX: e.clientX - originLeft,
      scrollLeft: el.scrollLeft,
      dragged: false,
    };
  }, []);

  const onMouseMove = useCallback((e: React.MouseEvent<T>) => {
    const el = ref.current;
    if (!el || !state.current.down) return;
    const x = e.clientX - state.current.originLeft;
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
