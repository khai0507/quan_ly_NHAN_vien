import 'dotenv/config';

import crypto from 'node:crypto';

import { createApp } from './app/createApp';
import { createStore } from './app/store';

const port = Number(process.env.PORT || 3000);
const jwtSecret = process.env.JWT_SECRET || 'attendance-secret';
const qrAutoCreateHour = Number(process.env.QR_AUTO_CREATE_HOUR || 7);

process.on('unhandledRejection', (error) => {
  console.error('[runtime] Unhandled promise rejection', error);
});

process.on('uncaughtException', (error) => {
  console.error('[runtime] Uncaught exception', error);
});

function currentLocalDateParts() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return {
    now,
    workDate: local.toISOString().slice(0, 10),
    currentHour: local.getHours()
  };
}

async function ensureDailyQrSession(store: Awaited<ReturnType<typeof createStore>>) {
  const db = store.get();
  db.qrAttendanceSessions ??= [];
  const { now, workDate, currentHour } = currentLocalDateParts();
  const nowIso = now.toISOString();

  for (const session of db.qrAttendanceSessions) {
    if (session.status === 'ACTIVE' && session.expiresAt < nowIso) {
      session.status = 'EXPIRED';
    }
  }

  const alreadyExists = db.qrAttendanceSessions.some(
    (session) => session.workDate === workDate && session.mode === 'CHECK_IN' && session.createdBy === 'system-auto' && session.status !== 'CLOSED'
  );

  if (!alreadyExists && currentHour >= qrAutoCreateHour) {
    db.qrAttendanceSessions.push({
      id: (db.qrAttendanceSessions.length ? db.qrAttendanceSessions[db.qrAttendanceSessions.length - 1].id : 0) + 1,
      token: crypto.randomBytes(8).toString('hex').toUpperCase(),
      title: `QR check-in toàn công ty ${workDate}`,
      workDate,
      shiftId: null,
      mode: 'CHECK_IN',
      status: 'ACTIVE',
      expiresAt: `${workDate}T23:59:59.000Z`,
      createdAt: nowIso,
      createdBy: 'system-auto',
      note: `Tự động sinh lúc ${qrAutoCreateHour}h sáng cho toàn công ty`
    });
    await store.save();
    console.log(`[QR] Auto-created daily company QR check-in for ${workDate}`);
  } else if (db.qrAttendanceSessions.some((session) => session.status === 'EXPIRED')) {
    await store.save();
  }
}

async function start() {
  const store = await createStore();
  await ensureDailyQrSession(store);
  setInterval(() => {
    ensureDailyQrSession(store).catch((error) => console.error('[QR] Auto-create failed', error));
  }, 60_000);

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
