import * as scan from './scan.js';
import * as cleanup from './cleanup.js';
import * as clean from './clean.js';
import * as memory from './memory.js';
import * as startup from './startup.js';
import * as health from './health.js';

/** Para acrescentar uma área (clean...), importe o módulo e inclua na lista. */
export const registrars = [scan.register, cleanup.register, clean.register, memory.register, startup.register, health.register];
