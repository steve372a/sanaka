export function mount(canvas: HTMLCanvasElement, mobile: boolean): {
  select(i: number): void;
  hover(i: number | null): void;
  dispose(): void;
};
