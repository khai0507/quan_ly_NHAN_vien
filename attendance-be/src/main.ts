import 'dotenv/config';

import { createApp } from './app/createApp';
import { createStore } from './app/store';

const port = Number(process.env.PORT || 3000);
const jwtSecret = process.env.JWT_SECRET || 'attendance-secret';

async function start() {
  const store = await createStore();
  const app = createApp(store, jwtSecret);

  app.listen(port, () => {
    const status = store.getStatus();
    console.log(`attendance-be listening on http://localhost:${port}`);
    console.log(`store driver=${status.activeDriver} fallback=${status.fallbackReason ?? 'none'}`);
  });
}

start().catch((error) => {
  console.error('Failed to start attendance-be', error);
  process.exit(1);
});
