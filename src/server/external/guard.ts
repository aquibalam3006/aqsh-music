import "server-only";
import type { SearchOutcome } from "./types";

/**
 * Protecting the sources' allowances (Phase 4.3). YouTube allows a new
 * project 100 searches a day and Spotify shares one quota across all of a
 * developer's apps, so:
 *
 * - identical searches are answered from memory for a while (`remember`),
 *   and concurrent identical searches share one request;
 * - each visitor may start only so many *new* upstream searches per window
 *   (`allowVisitor`);
 * - when a source says "slow down" or "quota used up", nobody asks it again
 *   until it said to (`coolDown` / `cooling`).
 *
 * All of this lives in the server process's memory: enough for one server,
 * and it resets on deploy. Failures are never cached.
 */

type Entry = { at: number; value: SearchOutcome & { status: "ok" } };
const MAX_ENTRIES = 500;

export function makeCache(ttlMs: number) {
  const entries = new Map<string, Entry>();
  const inFlight = new Map<string, Promise<SearchOutcome>>();
  return async function remember(key: string, load: () => Promise<SearchOutcome>): Promise<SearchOutcome> {
    const hit = entries.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return { ...hit.value, cached: true };
    if (hit) entries.delete(key);
    const pending = inFlight.get(key);
    if (pending) return pending;
    const run = load()
      .then((value) => {
        if (value.status === "ok") {
          entries.set(key, { at: Date.now(), value });
          // Oldest first: Map keeps insertion order.
          while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
        }
        return value;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, run);
    return run;
  };
}

/** Upstream searches a single visitor (IP) may start per window. Cached answers don't count. */
const VISITOR_LIMIT = 20;
const VISITOR_WINDOW_MS = 10 * 60 * 1000;
const visitors = new Map<string, number[]>();

/** Seconds until this visitor may search again, or 0 (and the search is counted). */
export function allowVisitor(ip: string, limit = VISITOR_LIMIT): number {
  const now = Date.now();
  const recent = (visitors.get(ip) ?? []).filter((t) => now - t < VISITOR_WINDOW_MS);
  if (recent.length >= limit) {
    visitors.set(ip, recent);
    return Math.ceil((recent[0] + VISITOR_WINDOW_MS - now) / 1000);
  }
  recent.push(now);
  visitors.set(ip, recent);
  if (visitors.size > 10_000) {
    for (const [key, times] of visitors) if (times.every((t) => now - t >= VISITOR_WINDOW_MS)) visitors.delete(key);
  }
  return 0;
}

const cooldowns = new Map<string, { until: number; kind: "rate-limited" | "quota"; message: string }>();

export function coolDown(source: string, seconds: number, kind: "rate-limited" | "quota", message: string) {
  cooldowns.set(source, { until: Date.now() + Math.max(1, seconds) * 1000, kind, message });
}

/** The error to answer with while a source is cooling down, or null. */
export function cooling(source: string): SearchOutcome | null {
  const c = cooldowns.get(source);
  if (!c) return null;
  const left = Math.ceil((c.until - Date.now()) / 1000);
  if (left <= 0) {
    cooldowns.delete(source);
    return null;
  }
  return { status: "error", kind: c.kind, message: c.message, retryAfterSeconds: left };
}

/** Retry-After (seconds or an HTTP date) → seconds, with a fallback. */
export function retryAfter(header: string | null, fallback: number): number {
  if (!header) return fallback;
  const n = Number(header);
  if (Number.isFinite(n) && n >= 0) return Math.min(Math.ceil(n), 24 * 3600);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(1, Math.ceil((date - Date.now()) / 1000)) : fallback;
}

/** Seconds until the next midnight in Pacific Time, when YouTube's daily quota resets. */
export function secondsUntilPacificMidnight(now = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const elapsed = get("hour") * 3600 + get("minute") * 60 + get("second");
  return Math.max(60, 24 * 3600 - elapsed);
}

/** A readable "in 3 minutes" / "in 2 hours". */
export function inTime(seconds: number): string {
  if (seconds < 90) return `in ${Math.max(1, Math.round(seconds))} seconds`;
  if (seconds < 90 * 60) return `in ${Math.round(seconds / 60)} minutes`;
  return `in about ${Math.round(seconds / 3600)} hours`;
}
