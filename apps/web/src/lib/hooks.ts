import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

const queries = new Map<string, MediaQueryList>();
const query = (q: string): MediaQueryList => {
  let m = queries.get(q);
  if (!m) {
    m = matchMedia(q);
    queries.set(q, m);
  }
  return m;
};

export function useMedia(q: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      const m = query(q);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    [q],
  );
  return useSyncExternalStore(subscribe, () => query(q).matches);
}
/** The rail and side panels appear at this width. Matches Tailwind's `lg`. */
export const useDesktop = (): boolean => useMedia('(min-width: 1024px)');
export const useTablet = (): boolean => useMedia('(min-width: 640px)');
/** A phone held sideways. The least width leaves out an upright phone whose keyboard has made the page short. */
export const useSideways = (): boolean =>
  useMedia('(min-width: 560px) and (max-width: 1023px) and (max-height: 480px)');

/** Content size of an element. Zero until it has been measured. */
export function useSize<T extends Element>(ref: RefObject<T | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = (width: number, height: number) =>
      setSize((s) =>
        Math.abs(s.width - width) < 0.5 && Math.abs(s.height - height) < 0.5 ? s : { width, height },
      );
    const box = el.getBoundingClientRect();
    read(box.width, box.height);
    const ro = new ResizeObserver(([e]) => e && read(e.contentRect.width, e.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** The latest value, readable from callbacks that outlive a render. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
