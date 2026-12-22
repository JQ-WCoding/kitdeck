// Types for model.js (ported unchanged from herdr/mods/kitdeck/model.js); snapshots are `kitdeck --json`.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Snap = any;
export type Plugin = { version: string; root: string; skills: { name: string; description?: string; hint?: string; user_only?: boolean; path?: string }[] } | null;
export type Item = { key: string; kind: string; group: string; d: any; [k: string]: any };
export const KIND: Record<string, string>;
export const VERD: Record<string, string>;
export const GROUP: Record<string, string>;
export const CHECK: Record<string, [string, string]>;
export const DOCCOLOR: Record<string, string>;
export const DEVKIT_CMD: { install: string[]; update: string[] };
export const TABS: [string, string, string, string][];
export const RECENT_DAYS: number;
export const HIDDEN_SKILLS: string[];
export function items(s: Snap, plugin: Plugin | undefined, tab: string, opts?: { fold?: Record<string, boolean>; filter?: string }): Item[];
export function taskLine(d: any): [string, string];
export function svcLine(d: any): [string, string, string];
export function svcSum(svcs: any[]): string;
export function canStop(s: Snap): boolean;
export function age(secs: number): string;
export function when(s?: string): string;
export function base(p: string): string;
export function setupScore(s: Snap, plugin?: Plugin): [number, number];
export function setupGaps(s: Snap, plugin?: Plugin): boolean;
export function devkitNeed(plugin: Plugin | undefined): "install" | "update" | null;
export function required(c: any): boolean;
export function isOld(d: any): boolean;
export function daysAgo(d: any): number;
