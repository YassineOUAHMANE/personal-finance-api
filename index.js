import { listen } from './src/server.js';

listen(Number(process.env.PORT) || 3000);
