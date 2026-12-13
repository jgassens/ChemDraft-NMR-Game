/**
 * A recording stand-in for a canvas 2D context (jsdom has none), for tests that need the page's real
 * drawing code to run: every method is a no-op that is recorded, measureText measures 0.6 em per character
 * of the current font's size (a monospace stand-in), and the pills' round rectangles and texts can be read
 * back.
 */
export interface RecordedCall {
  name: string;
  args: unknown[];
}

export interface FakeContext2d {
  context: CanvasRenderingContext2D;
  calls: RecordedCall[];
  /** Clear the record (the page repaints every frame). */
  reset(): void;
}

export function fakeContext2d(): FakeContext2d {
  const calls: RecordedCall[] = [];
  const state: Record<string | symbol, unknown> = { font: "10px sans-serif", globalAlpha: 1 };
  const fontSize = () => Number(/(\d+(?:\.\d+)?)px/.exec(String(state.font))?.[1] ?? 10);
  const methods: Record<string, (...args: unknown[]) => unknown> = {
    measureText: (text: unknown) => ({ width: [...String(text)].length * fontSize() * 0.6 }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    getLineDash: () => []
  };
  const context = new Proxy(state, {
    get(target, key) {
      if (key in methods) {
        return (...args: unknown[]) => {
          calls.push({ name: String(key), args });
          return methods[key as string](...args);
        };
      }
      if (key in target) return target[key];
      return (...args: unknown[]) => {
        calls.push({ name: String(key), args });
        return undefined;
      };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    }
  }) as unknown as CanvasRenderingContext2D;
  return { context, calls, reset: () => calls.splice(0, calls.length) };
}
