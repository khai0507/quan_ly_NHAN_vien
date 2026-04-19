import 'dotenv/config';

import crypto from 'node:crypto';

import { createApp } from './app/createApp';
import { createStore } from './app/store';

const port = Number(process.env.PORT || 3000);
const jwtSecret = process.env.JWT_SECRET || 'attendance-secret';
const qrAutoCheckInHour = Number(process.env.QR_AUTO_CHECKIN_HOUR || 7);
const qrAutoCheckOutHour = Number(process.env.QR_AUTO_CHECKOUT_HOUR || 17);

process.on('unhandledRejection', (error) => {
  console.error('[runtime] Unhandled promise rejection', error);
});

process.on('uncaughtException', (error) => {
  console.error('[runtime] Uncaught exception', error);
});

function currentLocalDateParts() {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23'
  });
  const parts = Object.fromEntries(formatter.formatToParts(now).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return {
    now,
    workDate: `${parts.year}-${parts.month}-${parts.day}`,
    currentHour: Number(parts.hour)
  };
}

function nextSessionId(sessions: { id: number }[]) {
  return sessions.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

async function ensureDailyQrSession(store: Awaited<ReturnType<typeof createStore>>) {
  const db = store.get();
  db.qrAttendanceSessions ??= [];
  const { now, workDate, currentHour } = currentLocalDateParts();
  const nowIso = now.toISOString();
  let changed = false;

  for (const session of db.qrAttendanceSessions) {
    if (session.status === 'ACTIVE' && session.expiresAt < nowIso) {
      session.status = 'EXPIRED';
      changed = true;
      continue;
    }

    if (session.createdBy === 'system-auto' && session.workDate === workDate && session.mode === 'CHECK_OUT' && currentHour < qrAutoCheckOutHour && session.status === 'ACTIVE') {
      session.status = 'CLOSED';
      changed = true;
    }
  }

  const autoDefinitions = [
    {
      mode: 'CHECK_IN' as const,
      hour: qrAutoCheckInHour,
      title: `QR check-in toàn công ty ${workDate}`,
      note: `Tự động sinh lúc ${qrAutoCheckInHour}h sáng cho toàn công ty`,
      logLabel: 'check-in'
    },
    {
      mode: 'CHECK_OUT' as const,
      hour: qrAutoCheckOutHour,
      title: `QR check-out toàn công ty ${workDate}`,
      note: `Tự động sinh lúc ${qrAutoCheckOutHour}h cho toàn công ty`,
      logLabel: 'check-out'
    }
  ];

  for (const definition of autoDefinitions) {
    const alreadyExists = db.qrAttendanceSessions.some(
      (session) => session.workDate === workDate && session.mode === definition.mode && session.createdBy === 'system-auto' && session.status !== 'CLOSED'
    );

    if (!alreadyExists && currentHour >= definition.hour) {
      db.qrAttendanceSessions.push({
        id: nextSessionId(db.qrAttendanceSessions),
        token: crypto.randomBytes(8).toString('hex').toUpperCase(),
        title: definition.title,
        workDate,
        shiftId: null,
        mode: definition.mode,
        status: 'ACTIVE',
        expiresAt: `${workDate}T23:59:59.000Z`,
        createdAt: nowIso,
        createdBy: 'system-auto',
        note: definition.note
      });
      changed = true;
      console.log(`[QR] Auto-created daily company QR ${definition.logLabel} for ${workDate}`);
    }
  }

  if (changed) {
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
