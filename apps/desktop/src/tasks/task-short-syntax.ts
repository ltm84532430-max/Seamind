/* ==========================================================================
   Super Productivity–Inspired Short Syntax Parser (Pure, Zero DOM/React)
   Supports:
   - #tag (Chinese/English/digits/-/_)
   - +project (prefix match against existing plans, case-insensitive)
   - Duration estimate: 30m, 1.5h, 2h15m, 45分钟, 1小时
   - Schedule date / time: @today/@今天, @tomorrow/@明天, @周三/@wed, @12-25, @2026-12-25, @14:30
   - Hard deadline: !today/!今天, !tomorrow/!明天, !friday/!周五, !2026-12-30
   - Priority: p1 (高/3), p2 (中/2), p3 (低/1)
   ========================================================================== */

import { localToday, parseDateKey, shiftedDateByDays } from './calendar-model';
import type { LearningPlan, TaskTag } from './types';

export interface ParsedShortSyntax {
  title: string;
  tagNames: string[];
  matchedTagIds: string[];
  planToken: string | null;
  matchedPlanId: string | null;
  estimateMinutes: number | null;
  scheduledDate: string | null;
  scheduledStartMinute: number | null;
  dueDate: string | null;
  priority: number | null;
}

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  日: 0,
  天: 0,
  mon: 1,
  monday: 1,
  一: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  二: 2,
  wed: 3,
  wednesday: 3,
  三: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  四: 4,
  fri: 5,
  friday: 5,
  五: 5,
  sat: 6,
  saturday: 6,
  六: 6,
};

function resolveRelativeDate(raw: string, today: string): string | null {
  const token = raw.trim().toLowerCase();
  if (!token) return null;
  if (token === 'today' || token === '今天' || token === '今日') return today;
  if (
    token === 'tomorrow' ||
    token === 'tmr' ||
    token === '明天' ||
    token === '明日'
  ) {
    return shiftedDateByDays(today, 1);
  }
  if (token === '后天') return shiftedDateByDays(today, 2);

  if (parseDateKey(token)) return token;

  // MM-DD or M-D
  const md = /^(\d{1,2})[-/](\d{1,2})$/.exec(token);
  if (md) {
    const year = today.slice(0, 4);
    const candidate = `${year}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
    if (parseDateKey(candidate)) {
      if (candidate < today) {
        const nextYear = `${Number(year) + 1}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`;
        return parseDateKey(nextYear) ? nextYear : candidate;
      }
      return candidate;
    }
  }

  // Weekday (周三 / 星期三 / wed / friday)
  const stripped = token.replace(/^(?:周|星期)/, '');
  const targetDay = WEEKDAY_MAP[stripped];
  if (targetDay !== undefined) {
    const base = new Date(`${today}T12:00:00`);
    const current = base.getDay();
    let diff = (targetDay - current + 7) % 7;
    if (diff === 0) diff = 7;
    return shiftedDateByDays(today, diff);
  }

  return null;
}

function parseClockMinutes(raw: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function parseDurationMinutes(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  const combo =
    /^(\d+(?:\.\d+)?)(?:h|hr|hrs|小时)(\d+)(?:m|min|mins|分钟?)?$/.exec(s);
  if (combo) {
    const total = Math.round(Number(combo[1]) * 60 + Number(combo[2]));
    return total > 0 && total <= 1440 * 7 ? total : null;
  }

  const hours = /^(\d+(?:\.\d+)?)(?:h|hr|hrs|小时)$/.exec(s);
  if (hours) {
    const total = Math.round(Number(hours[1]) * 60);
    return total > 0 && total <= 1440 * 7 ? total : null;
  }

  const mins = /^(\d+)(?:m|min|mins|分钟?)$/.exec(s);
  if (mins) {
    const total = Number(mins[1]);
    return total > 0 && total <= 1440 * 7 ? total : null;
  }

  return null;
}

export function parseTaskShortSyntax(
  input: string,
  plans: readonly LearningPlan[] = [],
  tags: readonly TaskTag[] = [],
  today: string = localToday(),
): ParsedShortSyntax {
  const tokens = input.trim().split(/\s+/).filter(Boolean);
  const titleParts: string[] = [];
  const tagNames: string[] = [];
  const matchedTagIds: string[] = [];
  const seenTagNames = new Set<string>();
  const seenTagIds = new Set<string>();
  let planToken: string | null = null;
  let matchedPlanId: string | null = null;
  let estimateMinutes: number | null = null;
  let scheduledDate: string | null = null;
  let scheduledStartMinute: number | null = null;
  let dueDate: string | null = null;
  let priority: number | null = null;

  for (const token of tokens) {
    // #tag
    if (token.startsWith('#') && token.length > 1) {
      const name = token.slice(1).trim();
      if (name && !seenTagNames.has(name.toLowerCase())) {
        seenTagNames.add(name.toLowerCase());
        tagNames.push(name);
        const existing = tags.find(
          (t) => t.title.toLowerCase() === name.toLowerCase(),
        );
        if (existing && !seenTagIds.has(existing.id)) {
          seenTagIds.add(existing.id);
          matchedTagIds.push(existing.id);
        }
      }
      continue;
    }

    // +project (prefix match)
    if (token.startsWith('+') && token.length > 1 && planToken === null) {
      const candidate = token.slice(1).trim();
      const lower = candidate.toLowerCase();
      const exact = plans.find((p) => p.title.toLowerCase() === lower);
      const prefix =
        exact ?? plans.find((p) => p.title.toLowerCase().startsWith(lower));
      if (prefix) {
        planToken = prefix.title;
        matchedPlanId = prefix.id;
        continue;
      }
      // Keep unmatched +token in title so users writing "C++" aren't mangled
      titleParts.push(token);
      continue;
    }

    // @date or @HH:MM
    if (token.startsWith('@') && token.length > 1) {
      const body = token.slice(1);
      const clock = parseClockMinutes(body);
      if (clock !== null) {
        scheduledStartMinute = clock;
        if (!scheduledDate) scheduledDate = today;
        continue;
      }
      const date = resolveRelativeDate(body, today);
      if (date) {
        scheduledDate = date;
        continue;
      }
    }

    // !dueDate
    if (token.startsWith('!') && token.length > 1) {
      const date = resolveRelativeDate(token.slice(1), today);
      if (date) {
        dueDate = date;
        continue;
      }
    }

    // p1 (高=3), p2 (中=2), p3 (低=1)
    if (priority === null && /^p[123]$/i.test(token)) {
      const digit = Number(token[1]);
      priority = digit === 1 ? 3 : digit === 2 ? 2 : 1;
      continue;
    }

    // duration estimate
    if (estimateMinutes === null) {
      const dur = parseDurationMinutes(token);
      if (dur !== null) {
        estimateMinutes = dur;
        continue;
      }
    }

    titleParts.push(token);
  }

  return {
    title: titleParts.join(' ').trim(),
    tagNames,
    matchedTagIds,
    planToken,
    matchedPlanId,
    estimateMinutes,
    scheduledDate,
    scheduledStartMinute,
    dueDate,
    priority,
  };
}

export function formatMinutesCompact(
  minutes: number | null | undefined,
): string {
  if (!minutes || minutes <= 0) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0 && m > 0) return `${h}h${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export function formatElapsedClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatMinuteOfDay(minute: number | null | undefined): string {
  if (minute == null || !Number.isFinite(minute)) return '';
  const clamped = Math.max(0, Math.min(1439, Math.round(minute)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
