export type LivingHeartbeat = {
  sender_id: string;
  event_type: string;
  message?: string | null;
  created_at: string;
};

export type UpcomingEventHint = {
  title: string;
  days: number;
};

export type GreetingContext = {
  userId?: string | null;
  partnerName: string | null;
  partnerId: string | null;
  latestHeartbeat: LivingHeartbeat | null;
  recentHeartbeats?: LivingHeartbeat[];
  distKm: number | null;
  currentlyTogether: boolean;
  lastMetDays: number | null;
  pairedSince: string | null;
  partnerLastSeen?: string | null;
  partnerProtectOn?: boolean;
  photoCount?: number;
  nextUpcomingEvent?: UpcomingEventHint | null;
  now?: Date;
};

export type GreetingVeil = {
  leftColor: string;
  topColor: string;
  bottomStart: string;
  bottomEnd: string;
};

/** Subtle time-of-day atmospheric tint for the Home hero gradient overlay. */
export function getGreetingVeil(hour: number): GreetingVeil {
  // Always fade cleanly into the app background (#09100F) at the bottom edge.
  if (hour >= 5 && hour < 12) {
    // Soft warm-dawn obsidian tint
    return {
      leftColor: '#13120E',
      topColor: '#14120E',
      bottomStart: '#0D110F',
      bottomEnd: '#09100F',
    };
  }
  if (hour >= 12 && hour < 17) {
    // Crisp neutral obsidian-teal daylight
    return {
      leftColor: '#091211',
      topColor: '#0A1312',
      bottomStart: '#09100F',
      bottomEnd: '#09100F',
    };
  }
  if (hour >= 17 && hour < 21) {
    // Soft twilight obsidian
    return {
      leftColor: '#0C0F14',
      topColor: '#0D1016',
      bottomStart: '#09100F',
      bottomEnd: '#09100F',
    };
  }
  // Calm midnight-teal night
  return {
    leftColor: '#060D11',
    topColor: '#060D12',
    bottomStart: '#070F10',
    bottomEnd: '#09100F',
  };
}

function dayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date.getTime() - start.getTime();
  return Math.floor(diff / 86_400_000);
}

function shortAge(minutes: number): string {
  if (minutes < 1) return 'just now';
  if (minutes === 1) return '1m ago';
  return `${Math.floor(minutes)}m ago`;
}

function pick<T>(items: readonly T[], seed: number): T {
  return items[Math.abs(seed) % items.length];
}

function heartbeatLabel(eventType: string): string {
  switch (eventType) {
    case 'hug': return 'hug';
    case 'kiss': return 'kiss';
    case 'missing_you': return '“miss you”';
    case 'good_morning': return 'good morning';
    case 'good_night': return 'good night';
    case 'thinking_of_you': return 'thought';
    default: return 'note';
  }
}

function isSameLocalDay(iso: string, ref: Date): boolean {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return false;
  return (
    dt.getFullYear() === ref.getFullYear()
    && dt.getMonth() === ref.getMonth()
    && dt.getDate() === ref.getDate()
  );
}

/**
 * Returns a short, warm, context-aware 1–2 line whisper shown beneath the
 * Home greeting name. Priority order ensures fresh live moments always win.
 */
export function getLivingWhisper(ctx: GreetingContext): string {
  const now = ctx.now ?? new Date();
  const hour = now.getHours();
  const dow = now.getDay();
  const isWeekend = dow === 0 || dow === 6;
  const doy = dayOfYear(now);
  // Rotate every ~3 hours so Home feels alive throughout the day instead of static all day.
  const slot = doy * 8 + Math.floor(hour / 3);
  const first = ctx.partnerName?.trim().split(' ')[0] || '';
  const allHeartbeats = ctx.recentHeartbeats && ctx.recentHeartbeats.length > 0
    ? ctx.recentHeartbeats
    : ctx.latestHeartbeat ? [ctx.latestHeartbeat] : [];
  const latest = allHeartbeats[0] ?? ctx.latestHeartbeat ?? null;

  if (!first) {
    return 'Whenever you’re ready,\nlink your two worlds.';
  }

  // 1. Fresh heartbeat sent by partner in the last 20 minutes
  if (latest && ctx.partnerId && latest.sender_id === ctx.partnerId) {
    const mins = (now.getTime() - new Date(latest.created_at).getTime()) / 60_000;
    if (mins >= -1 && mins <= 20) {
      const age = shortAge(Math.max(0, mins));
      switch (latest.event_type) {
        case 'hug':
          return `${first} sent a hug —\nclose right now · ${age}.`;
        case 'kiss':
          return `${first} sent a kiss\nyour way · ${age}.`;
        case 'missing_you':
          return `${first} is missing you\nright now · ${age}.`;
        case 'good_morning':
          return `Good morning from ${first}\n· ${age}.`;
        case 'good_night':
          return `Sweet dreams from ${first}\n· ${age}.`;
        case 'thinking_of_you':
          return `${first} is thinking of you\n· ${age}.`;
        default: {
          const custom = latest.message?.trim();
          if (custom && !custom.startsWith('e2ee:v1:') && custom.length <= 42) {
            return `“${custom}”\n— ${first} · ${age}`;
          }
          return `${first} sent a note\njust for you · ${age}.`;
        }
      }
    }
  }

  // 2. Currently together (active Meet-up)
  if (ctx.currentlyTogether) {
    return pick(
      [
        'No distance right now.\nHold onto this.',
        'Same sky, same room.\nStay in the moment.',
        `Right here, side by side\nwith ${first}.`,
      ],
      slot,
    );
  }

  // 3. Very close live distance
  if (ctx.distKm !== null && ctx.distKm < 0.25) {
    return `Right next to ${first}\nright now.`;
  }
  if (ctx.distKm !== null && ctx.distKm < 5) {
    return `Only ${ctx.distKm.toFixed(1)} km between\nyou and ${first}.`;
  }

  // 4. Partner has Protect my love turned on
  if (ctx.partnerProtectOn) {
    return `${first}’s phone is tucked safe.\nStill right beside her.`;
  }

  // 5. Your own recent sent moment waiting warmly (last 15 minutes)
  if (latest && ctx.userId && latest.sender_id === ctx.userId) {
    const mins = (now.getTime() - new Date(latest.created_at).getTime()) / 60_000;
    if (mins >= -1 && mins <= 15) {
      const age = shortAge(Math.max(0, mins));
      const label = heartbeatLabel(latest.event_type);
      return `Your ${label} is sitting warmly\nwith ${first} · ${age}.`;
    }
  }

  // 6. Big connected milestone day
  const pairedDays = ctx.pairedSince
    ? Math.floor((now.getTime() - new Date(ctx.pairedSince).getTime()) / 86_400_000)
    : null;
  if (
    pairedDays !== null
    && pairedDays > 0
    && ([7, 14, 30, 50, 100, 150, 200, 250, 300, 365, 500, 730, 1000].includes(pairedDays)
      || (pairedDays > 365 && pairedDays % 365 === 0))
  ) {
    return `${pairedDays} days connected\nwith ${first}.`;
  }

  // 7. Upcoming special date countdown from Memories (today or within 7 days)
  if (ctx.nextUpcomingEvent && ctx.nextUpcomingEvent.days >= 0 && ctx.nextUpcomingEvent.days <= 7) {
    const title = ctx.nextUpcomingEvent.title.trim().slice(0, 28);
    if (title) {
      if (ctx.nextUpcomingEvent.days === 0) {
        return `Today is ${title}.\nHold onto every second with ${first}.`;
      }
      if (ctx.nextUpcomingEvent.days === 1) {
        return `One more sleep until ${title}\nwith ${first}.`;
      }
      return `${ctx.nextUpcomingEvent.days} days until ${title} —\nalready feeling closer.`;
    }
  }

  // 8. Partner recently active within last 10 minutes (presence pull)
  if (
    ctx.partnerId
    && ctx.partnerLastSeen
    && now.getTime() - new Date(ctx.partnerLastSeen).getTime() <= 10 * 60_000
    && slot % 2 === 0
  ) {
    return `${first} was just here —\nmaybe feeling the same pull.`;
  }

  // 9. Mutual reached-out today
  if (ctx.userId && ctx.partnerId && allHeartbeats.length >= 2) {
    const mineToday = allHeartbeats.some((h) => h.sender_id === ctx.userId && isSameLocalDay(h.created_at, now));
    const partnerToday = allHeartbeats.some((h) => h.sender_id === ctx.partnerId && isSameLocalDay(h.created_at, now));
    if (mineToday && partnerToday && slot % 3 === 0) {
      return `You both reached for each other\ntoday. Keep that close.`;
    }
  }

  // 10. Rotating everyday milestones & live distance whispers
  const dynamicPool: string[] = [];
  if (ctx.distKm !== null && ctx.distKm >= 5 && ctx.distKm < 15) {
    dynamicPool.push(`Under the same sky tonight —\njust ${Math.round(ctx.distKm)} km to ${first}.`);
  }
  if (ctx.distKm !== null && ctx.distKm >= 50) {
    dynamicPool.push(`${Math.round(ctx.distKm)} km between your hands,\nzero between your hearts.`);
  }
  if (pairedDays !== null && pairedDays >= 2) {
    dynamicPool.push(`Day ${pairedDays} of choosing ${first}.`);
  }
  if (typeof ctx.photoCount === 'number' && ctx.photoCount >= 2) {
    dynamicPool.push(`${ctx.photoCount} memories saved together —\nand still counting.`);
  }
  if (ctx.lastMetDays !== null && ctx.lastMetDays >= 1) {
    dynamicPool.push(
      ctx.lastMetDays === 1
        ? `1 day since your last hug.\nWorth the wait.`
        : `${ctx.lastMetDays} days since your last hug.\nWorth the wait.`,
    );
  }
  if (dynamicPool.length > 0 && slot % 2 === 1) {
    return pick(dynamicPool, slot);
  }

  // 11. Weekend soft check-in (sprinkled during daytime on Sat/Sun)
  if (isWeekend && hour >= 8 && hour < 21 && slot % 3 === 2) {
    return pick(
      [
        `A softer weekend, saved just\nfor you and ${first}.`,
        `Slow weekend hours feel warmer\nwith ${first} in mind.`,
      ],
      slot,
    );
  }

  // 12. Micro time-of-day whispers (rotates every ~3 hours)
  if (hour >= 5 && hour < 8) {
    return pick(
      [
        `Did you sleep well?\n${first}’s probably waking up too.`,
        `First light, first thought —\nstill ${first}.`,
        `Before the day begins,\n${first}’s right with you.`,
      ],
      slot,
    );
  }
  if (hour >= 8 && hour < 12) {
    return pick(
      [
        `A quiet morning,\nstarting close to ${first}.`,
        `Carry a little warmth for ${first}\ninto your morning.`,
        `Hope the morning treats you kindly —\n${first}’s rooting for you.`,
      ],
      slot,
    );
  }
  if (hour >= 12 && hour < 14) {
    return pick(
      [
        `Take a breath and eat well —\n${first} wants you smiling.`,
        `Lunch break pause —\nstill thinking of ${first}.`,
      ],
      slot,
    );
  }
  if (hour >= 14 && hour < 17) {
    return pick(
      [
        `A quiet pause in the day\nfor ${first}.`,
        `Even in the busy hours,\n${first} isn’t far.`,
        `Halfway through the day,\nstill close to ${first}.`,
      ],
      slot,
    );
  }
  if (hour >= 17 && hour < 21) {
    return pick(
      [
        `The day slows down,\nand ${first} feels closer.`,
        `Even miles apart,\nthe evening feels shared.`,
        `Winding down softly\nwith ${first} in mind.`,
      ],
      slot,
    );
  }
  if (hour >= 21 && hour < 23) {
    return pick(
      [
        `Quiet night,\nsoftly close to ${first}.`,
        `Resting under the same sky\nas ${first}.`,
        `One last calm thought\nbefore sleep — ${first}.`,
      ],
      slot,
    );
  }
  // Late night (11 PM – 5 AM)
  return pick(
    [
      `Still awake? Same moon,\nsame thought — ${first}.`,
      `The world is quiet now;\n${first} isn’t far at all.`,
      `Late hours, gentle heart —\nclose to ${first}.`,
    ],
    slot,
  );
}

/** Returns true if partner sent a heartbeat or updated location within 10 minutes. */
export function isPartnerRecentlyActive(
  partnerId: string | null,
  latestHeartbeat: LivingHeartbeat | null,
  partnerLastSeen: string | null,
  nowMs = Date.now(),
): boolean {
  if (!partnerId) return false;
  const tenMinMs = 10 * 60_000;
  if (
    latestHeartbeat &&
    latestHeartbeat.sender_id === partnerId &&
    nowMs - new Date(latestHeartbeat.created_at).getTime() <= tenMinMs
  ) {
    return true;
  }
  if (partnerLastSeen && nowMs - new Date(partnerLastSeen).getTime() <= tenMinMs) {
    return true;
  }
  return false;
}
