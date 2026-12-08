// Malay dictionary: English text → Malay. Split by area; common.js defines shared terminology.
import common from './common.js';
import shell from './shell.js';
import orders from './orders.js';
import customers from './customers.js';
import system from './system.js';
import services from './services.js';

export default { ...services, ...system, ...customers, ...orders, ...shell, ...common };
