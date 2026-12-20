// Modules plug into the playground through the kit in app.js (see "module kit").
// Each exports default { id, nav, roleNav, access, seed(S, now, kit), install(kit) }.
import people from './people.js';
import money from './money.js';
import growth from './growth.js';
import platform from './platform.js';
import trust from './trust.js';
export const MODULES = [people, money, growth, platform, trust];
