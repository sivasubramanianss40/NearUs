export type LivingHeartbeat = {
  sender_id: string;
  event_type: string;
  message?: string | null;
  created_at: string;
};

export type GreetingContext = {
  partnerName: string | null;
  partnerId: string | null;
  latestHeartbeat: LivingHeartbeat | null;
  distKm: number | null;
  currentlyTogether: boolean;
  lastMetDays: number | null;
  pairedSince: string | null;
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

/**
 * Returns a short, warm, context-aware 1–2 line whisper shown beneath the
 * Home greeting name. Priority order ensures fresh live moments always win.
 */
export function getLivingWhisper(ctx: GreetingContext): string {
  const now = ctx.now ?? new Date();
  const hour = now.getHours();
  const doy = dayOfYear(now);
  const first = ctx.partnerName?.trim().split(' ')[0] || '';

  if (!first) {
    return 'Whenever you’re ready,\nlink your two worlds.';
  }

  // 1. Fresh heartbeat sent by partner in the last 15 minutes
  if (
    ctx.latestHeartbeat &&
    ctx.partnerId &&
    ctx.latestHeartbeat.sender_id === ctx.partnerId
  ) {
    const mins = (now.getTime() - new Date(ctx.latestHeartbeat.created_at).getTime()) / 60_000;
    if (mins >= -1 && mins <= 15) {
      const age = shortAge(Math.max(0, mins));
      switch (ctx.latestHeartbeat.event_type) {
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
          const custom = ctx.latestHeartbeat.message?.trim();
          if (custom && custom.length <= 42) {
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
      doy,
    );
  }

  // 3. Very close live distance
  if (ctx.distKm !== null && ctx.distKm < 0.25) {
    return `Right next to ${first}\nright now.`;
  }
  if (ctx.distKm !== null && ctx.distKm < 5) {
    return `Only ${ctx.distKm.toFixed(1)} km between\nyou and ${first}.`;
  }

  // 4. Connected milestone day
  if (ctx.pairedSince) {
    const pairedDays = Math.floor((now.getTime() - new Date(ctx.pairedSince).getTime()) / 86_400_000);
    if (pairedDays > 0 && ([7, 14, 30, 50, 100, 150, 200, 250, 300, 365, 500, 730, 1000].includes(pairedDays) || (pairedDays > 365 && pairedDays % 365 === 0))) {
      return `${pairedDays} days connected\nwith ${first}.`;
    }
  }

  // 5. Long-distance touch when far apart (rotates every other day)
  if (ctx.lastMetDays !== null && ctx.lastMetDays >= 1 && doy % 3 === 0) {
    if (ctx.distKm !== null && ctx.distKm >= 50) {
      return `${Math.round(ctx.distKm)} km apart — still\nthe first thought of the day.`;
    }
    return ctx.lastMetDays === 1
      ? `1 day since you saw ${first}.\nStill feels close.`
      : `${ctx.lastMetDays} days apart —\nstill close to ${first}.`;
  }

  // 6. Calm, rotating time-of-day whispers
  if (hour >= 5 && hour < 12) {
    return pick(
      [
        `Before the day begins,\n${first}’s with you.`,
        `A quiet morning,\nstarting close to ${first}.`,
        `First light, first thought —\nstill ${first}.`,
      ],
      doy,
    );
  }
  if (hour >= 12 && hour < 17) {
    return pick(
      [
        `A quiet pause in the day\nfor ${first}.`,
        `Even in the busy hours,\n${first} isn’t far.`,
        `Halfway through the day,\nstill close to ${first}.`,
      ],
      doy,
    );
  }
  if (hour >= 17 && hour < 21) {
    return pick(
      [
        `The day slows down,\nand ${first} feels closer.`,
        `Even miles apart,\nthe evening feels shared.`,
        `Winding down softly\nwith ${first} in mind.`,
      ],
      doy,
    );
  }
  return pick(
    [
      'Same moon, even from\ndifferent rooms.',
      `Quiet night,\nsoftly close to ${first}.`,
      `Resting under the same sky\nas ${first}.`,
    ],
    doy,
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
