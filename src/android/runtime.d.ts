import type { SakaMachine } from '../domain/schemas';
export function command(machine: SakaMachine, preview?: boolean): { binaryPath: string; args: string[] };
export const runtime: Partial<Window['electronAPI']['runtime']>;
