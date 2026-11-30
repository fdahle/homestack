import { addIcons } from './kit/icons.js';

// Puls's symbols, in the kit's style (24×24, 2px round stroke)
addIcons({
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
  // The app's own symbol: a heartbeat line
  pulse: '<path d="M2.5 12.5h4l2-5 3.5 10 3-8 1.5 3h5"/>',
  // A meal: plate with fork and knife
  plate: '<circle cx="12" cy="12.5" r="5"/><path d="M3.5 4v5.5a1.5 1.5 0 0 0 3 0V4M5 9.5V21M20.5 4c-1.7 1.2-2.5 3.4-2.5 6.5h2.5V21"/>',
  // Body weight: a scale
  scale: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M8.5 9.5a4.5 4.5 0 0 1 7 0"/><path d="m12 9.5 1.2-1.6"/>',
  // Claude's estimate
  sparkle: '<path d="M12 3.5c.6 4.2 2.3 5.9 6.5 6.5-4.2.6-5.9 2.3-6.5 6.5-.6-4.2-2.3-5.9-6.5-6.5 4.2-.6 5.9-2.3 6.5-6.5z"/><path d="M18.5 15.5c.2 1.6.9 2.3 2.5 2.5-1.6.2-2.3.9-2.5 2.5-.2-1.6-.9-2.3-2.5-2.5 1.6-.2 2.3-.9 2.5-2.5z"/>',
  // Training: a dumbbell
  dumbbell: '<path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8"/>',
  'chevron-left': '<path d="m15 6-6 6 6 6"/>',
  'chevron-right': '<path d="m9 6 6 6-6 6"/>',
  repeat: '<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19"/><path d="m16 3 3 3-3 3"/><path d="M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5"/><path d="m8 21-3-3 3-3"/>',
  cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5 3.8 3.8 0 0 1-.4 7.5z"/><path d="M9.5 13.8l2 2 3.5-3.6"/>',
  'cloud-up': '<path d="M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5 3.8 3.8 0 0 1-.4 7.5z"/><path d="M12 16.5v-5M9.8 13.6 12 11.4l2.2 2.2"/>',
  'cloud-off': '<path d="M6.4 9.5A4.5 4.5 0 0 0 7 18.5h10M9.4 5.6A6 6 0 0 1 17.9 11a3.8 3.8 0 0 1 2.2 5.9"/><path d="M4 4l16 16"/>',
});
