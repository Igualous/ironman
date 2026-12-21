import { CAST } from '../dialogue.js';

// Chapter 2 voices (registered as data on the shared dialogue cast).
Object.assign(CAST, {
  vanko: { name: 'Ivan Vanko', color: '#8fd0ff', pitch: 0.45, rate: 0.86, voice: 'm3' },
  happy: { name: 'Happy Hogan', color: '#d8c090', pitch: 0.7, rate: 1.02, voice: 'm2' },
  hammer: { name: 'Justin Hammer', color: '#e8d070', pitch: 0.95, rate: 1.16, voice: 'm' },
  announcer: { name: 'Race Announcer', color: '#e0e0e0', pitch: 0.9, rate: 1.12, voice: 'm2' },
  marshal: { name: 'Track Marshal', color: '#ffd080', pitch: 0.85, rate: 1.1, voice: 'm' },
  emcee: { name: 'Expo Host', color: '#ffd0f0', pitch: 1.2, rate: 1.08, voice: 'f' },
  caller: { name: 'Unknown Caller', color: '#c0c0c0', pitch: 0.6, rate: 0.95, voice: 'm3' },
  security: { name: 'Expo Security', color: '#b0c8e0', pitch: 0.8, rate: 1.08, voice: 'm2' },
});
