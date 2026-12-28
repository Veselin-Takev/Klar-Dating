import { env } from 'node:process';

env.VITE_EMULATOR = 'true';

await import('../server.ts');
