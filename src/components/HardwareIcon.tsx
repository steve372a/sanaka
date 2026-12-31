export const paths = {
  arch: 'M8 3h8v6H8zM3 15h7v6H3zM14 15h7v6h-7zM12 9v3M6.5 15v-3h11v3',
  accelerator: 'M3 18a10 10 0 1 1 18 0H3ZM12 15l5-6M6 12l1 1m5-6v1',
  machine: 'M3 3h18v18H3zM6.5 6.5h7v7h-7zM17 7v6M7 17h6m4 0h.1',
  memory: 'M2 6h20v11H2zM6 10v3m4-3v3m4-3v3m4-3v3M5 17v2m4-2v2m6-2v2m4-2v2',
  cpu: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  cores: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  sound: 'M3 9h4l5-4v14l-5-4H3zM16 9a4.5 4.5 0 0 1 0 6m3-9a8.5 8.5 0 0 1 0 12',
  gpu: 'M2 4v16m0-14h19v11H2m5 0v3h8v-3M14 11.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM17.5 10v3',
  custom: 'M4 7h6m4 0h6M4 17h2m4 0h10M10 5h4v4h-4zM6 15h4v4H6z',
  test: 'm4 12 5 5L20 6',
  file: 'M3 6h7l2 2h9v12H3zM3 10h18',
  firmware: 'M5 5h14v14H5zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M8 12l3 3 5-6'
};

export function HardwareIcon({ name }: { name: keyof typeof paths }) {
  return <svg className="hardware-icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
