import type { UpdateManifest } from '../src/types/electron';
export function detectUpdateChannel(version: string): 'release' | 'beta';
export function compareVersions(left: string, right: string): number;
export function normalizeManifest(raw: unknown): UpdateManifest;
export function isManifestCompatible(current: string, candidate: string): boolean;
