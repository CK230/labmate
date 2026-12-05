import { createApp } from './app.js';
import { config } from './config.js';

const app = await createApp();
await app.listen({ host: '127.0.0.1', port: config.port });
console.log(`LabMate API running at http://127.0.0.1:${config.port}`);
