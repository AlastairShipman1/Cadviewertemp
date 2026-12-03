// Small stroke icons (24x24 viewBox).
const s = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  select: s('<path d="M5 3l13 8-6 1.5L9 19z"/>'),
  shelf: s('<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 12h18"/>'),
  divider: s('<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M12 4v16"/>'),
  beam: s('<path d="M3 9h18v5H3z"/><path d="M3 9l3-3h18l-3 3M21 14l3-3V6"/>'),
  box: s('<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>'),
  hole: s('<rect x="3" y="5" width="18" height="14" rx="1"/><circle cx="12" cy="12" r="3.5"/>'),
  split: s('<rect x="3" y="7" width="18" height="10" rx="1"/><path d="M12 3v18" stroke-dasharray="2 2"/>'),
  measure: s('<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>'),
  load: s('<path d="M3 18h18"/><rect x="6" y="10" width="12" height="6"/><path d="M12 3v5M9.5 5.5L12 8l2.5-2.5"/>'),
  pointload: s('<path d="M12 3v14M7 12l5 5 5-5"/><path d="M4 21h16"/>'),
  support: s('<path d="M12 4l6 10H6z"/><path d="M4 18h16M6 21l2-3M10 21l2-3M14 21l2-3"/>'),
  undo: s('<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/>'),
  redo: s('<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 000 10h3"/>'),
  analyse: s('<path d="M3 17c4 0 5-10 9-10s5 10 9 10"/><path d="M3 21h18"/>'),
  eye: s('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: s('<path d="M3 3l18 18M10.6 6.1A10 10 0 0112 6c6 0 10 6 10 6a17 17 0 01-3.2 3.8M6.6 7.6A17 17 0 002 12s4 7 10 7a9.6 9.6 0 004.4-1.1"/>'),
  lock: s('<rect x="5" y="11" width="14" height="10" rx="1"/><path d="M8 11V7a4 4 0 018 0v4"/>'),
};
