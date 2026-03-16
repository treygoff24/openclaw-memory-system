export interface RelationalContext {
  isPersonalDm: boolean;
  recentTurnsPreserve: number;
}

/**
 * Determine if this session has relational significance.
 * Personal DMs with authorized senders get higher recentTurnsPreserve.
 *
 * Session key patterns (configurable):
 * - Discord: "agent:main:discord:direct:<userId>"
 * - Generic: contains "direct:" followed by a known sender ID
 */
export function resolveRelationalContext(params: {
  sessionKey: string;
  authorizedDmSenders: string[];
  defaultRecentTurns: number;  // from compaction config (usually 3)
  personalDmRecentTurns?: number; // default: 8
  dmPatterns?: string[]; // custom patterns, default: ['direct:']
}): RelationalContext {
  const {
    sessionKey,
    authorizedDmSenders,
    defaultRecentTurns,
    personalDmRecentTurns = 8,
    dmPatterns = ['direct:'],
  } = params;
  
  if (!sessionKey || authorizedDmSenders.length === 0) {
    return { isPersonalDm: false, recentTurnsPreserve: defaultRecentTurns };
  }
  
  // Check if session key matches a DM pattern with an authorized sender
  const isDm = dmPatterns.some(pattern => sessionKey.includes(pattern));
  if (!isDm) {
    return { isPersonalDm: false, recentTurnsPreserve: defaultRecentTurns };
  }
  
  // Check if any authorized sender ID appears in the session key
  // Extract the sender ID segment from the session key after the DM marker
  const isAuthorized = authorizedDmSenders.some(senderId => {
    // Look for the pattern: ...<dmMarker><senderId>... with word boundaries
    // The sender ID should be an exact segment (preceded by : or end of key)
    for (const pattern of dmPatterns) {
      const markerIndex = sessionKey.indexOf(pattern);
      if (markerIndex === -1) continue;
      const afterMarker = sessionKey.slice(markerIndex + pattern.length);
      // Extract the next segment (up to next : or end of string)
      const segment = afterMarker.split(':')[0];
      if (segment === senderId) return true;
    }
    return false;
  });
  
  if (isAuthorized) {
    return { isPersonalDm: true, recentTurnsPreserve: personalDmRecentTurns };
  }
  
  return { isPersonalDm: false, recentTurnsPreserve: defaultRecentTurns };
}