import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { cloneSeedDatabase } from './seed';
import { AppStore, Database, StoreDriver, StoreStatus } from './types';

function isTrue(value: string | undefined, fallback = false): boolean {
  if (value === undefined) {
    return fallback;
  }

  return /^(1|true|yes|on)$/i.test(value);
}

function resolveWorkspacePath(targetPath: string): string {
  return path.isAbsolute(targetPath) ? targetPath : path.resolve(process.cwd(), targetPath);
}

function createStatus(partial: Partial<StoreStatus>): StoreStatus {
  return {
    activeDriver: partial.activeDriver ?? 'file',
    fallbackReason: partial.fallbackReason ?? null,
    sqlServerConfigured: partial.sqlServerConfigured ?? false,
    sqlServerAvailable: partial.sqlServerAvailable ?? false,
    filePath: partial.filePath ?? null
  };
}

class MemoryStore implements AppStore {
  private state: Database;

  constructor(
    initialState: Database,
    private readonly persist: (state: Database) => Promise<void>,
    private readonly resetState: () => Promise<Database>,
    private readonly status: StoreStatus
  ) {
    this.state = initialState;
  }

  get(): Database {
    return this.state;
  }

  async save(): Promise<void> {
    await this.persist(this.state);
  }

  async replace(nextState: Database): Promise<void> {
    this.state = nextState;
    await this.persist(this.state);
  }

  async reset(): Promise<Database> {
    this.state = await this.resetState();
    return this.state;
  }

  getStatus(): StoreStatus {
    return this.status;
  }
}

async function createFileStore(filePath: string, status: StoreStatus): Promise<AppStore> {
  const resolvedFile = resolveWorkspacePath(filePath);
  await fs.mkdir(path.dirname(resolvedFile), { recursive: true });

  let state: Database;
  try {
    const raw = await fs.readFile(resolvedFile, 'utf8');
    state = normalizeDatabaseShape(JSON.parse(raw) as Database);
  } catch {
    state = normalizeDatabaseShape(cloneSeedDatabase());
    await fs.writeFile(resolvedFile, JSON.stringify(state, null, 2), 'utf8');
  }

  return new MemoryStore(
    state,
    async (nextState) => {
      await fs.writeFile(resolvedFile, JSON.stringify(nextState, null, 2), 'utf8');
    },
    async () => {
      const nextState = cloneSeedDatabase();
      await fs.writeFile(resolvedFile, JSON.stringify(nextState, null, 2), 'utf8');
      return nextState;
    },
    createStatus({ ...status, activeDriver: 'file', filePath: resolvedFile })
  );
}

function buildSqlServerArgs(action: 'load-state' | 'sync-database' | 'ensure-db' | 'run-sql-file', inputJsonPath?: string): string[] {
  const sqlHost = process.env.SQLSERVER_HOST || '127.0.0.1';
  const sqlPort = process.env.SQLSERVER_PORT ?? '0';
  const databaseName = process.env.SQLSERVER_DATABASE || 'attendance_management';
  const username = process.env.SQLSERVER_USER || 'sa';
  const password = process.env.SQLSERVER_PASSWORD || '';
  const powershellDriver = path.resolve(process.cwd(), 'scripts/sqlserver-driver.ps1');
  const connectTimeout = process.env.SQLSERVER_CONNECT_TIMEOUT_MS
    ? String(Math.max(1, Math.ceil(Number(process.env.SQLSERVER_CONNECT_TIMEOUT_MS) / 1000)))
    : '15';

  const args = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    powershellDriver,
    '-Action',
    action,
    '-SqlHost',
    sqlHost,
    '-SqlPort',
    sqlPort,
    '-DatabaseName',
    databaseName,
    '-ConnectTimeoutSeconds',
    connectTimeout
  ];

  if (isTrue(process.env.SQLSERVER_USE_INTEGRATED_SECURITY)) {
    args.push('-UseIntegratedSecurity');
  } else {
    args.push('-Username', username, '-Password', password);
  }

  if (isTrue(process.env.SQLSERVER_ENCRYPT)) {
    args.push('-Encrypt');
  }

  if (isTrue(process.env.SQLSERVER_TRUST_SERVER_CERTIFICATE, true)) {
    args.push('-TrustServerCertificate');
  }

  if (inputJsonPath) {
    args.push('-InputJsonPath', inputJsonPath);
  }

  return args;
}

function runPowerShell(args: string[]): string {
  const executable = process.env.POWERSHELL_EXECUTABLE || 'powershell';
  return execFileSync(executable, args, {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

function tryParseJson<T>(value: unknown): T | unknown {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();
  if (!trimmed || !['[', '{', '"'].includes(trimmed[0]!)) {
    return value;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return value;
  }
}

function ensureArray<T>(value: unknown): T[] {
  const parsedValue = tryParseJson<T[]>(value);
  if (Array.isArray(parsedValue)) {
    return parsedValue as T[];
  }
  if (parsedValue === null || parsedValue === undefined) {
    return [];
  }
  if (typeof parsedValue === 'object' && Object.keys(parsedValue as Record<string, unknown>).length === 0) {
    return [];
  }
  return [parsedValue as T];
}

function ensureObject(value: unknown): Record<string, unknown> {
  const parsedValue = tryParseJson<Record<string, unknown>>(value);
  if (typeof parsedValue === 'object' && parsedValue !== null && !Array.isArray(parsedValue)) {
    return parsedValue as Record<string, unknown>;
  }
  return {};
}

function ensureNumberArray(value: unknown): number[] {
  return ensureArray<number | string>(value)
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item));
}

function normalizeDatabaseShape(raw: Database): Database {
  const users = ensureArray<Database['users'][number]>(raw.users).map((user) => ({
    ...user,
    status: user.status ?? 'ACTIVE',
    failedLoginAttempts: Number.isFinite(user.failedLoginAttempts) ? Number(user.failedLoginAttempts) : 0,
    lockoutUntil: user.lockoutUntil ?? null,
    loginWindowStartedAt: user.loginWindowStartedAt ?? null,
    loginAttemptCount: Number.isFinite(user.loginAttemptCount) ? Number(user.loginAttemptCount) : 0
  }));

  const notifications = ensureArray<Database['notifications'][number]>(raw.notifications).map((notification) => ({
    ...notification,
    isReadByEmployeeIds: ensureNumberArray(notification.isReadByEmployeeIds)
  }));

  const auditLogs = ensureArray<Database['auditLogs'][number]>(raw.auditLogs).map((log) => ({
    ...log,
    metadata: ensureObject(log.metadata)
  }));

  return {
    ...raw,
    users,
    departments: ensureArray(raw.departments),
    employees: ensureArray(raw.employees),
    shifts: ensureArray(raw.shifts),
    schedules: ensureArray(raw.schedules),
    attendances: ensureArray(raw.attendances),
    requests: ensureArray(raw.requests),
    auditLogs,
    faceEvents: ensureArray(raw.faceEvents),
    passwordResetSessions: ensureArray(raw.passwordResetSessions),
    refreshSessions: ensureArray(raw.refreshSessions),
    notifications,
    attendanceDevices: ensureArray(raw.attendanceDevices),
    qrAttendanceSessions: ensureArray(raw.qrAttendanceSessions)
  };
}

async function createSqlServerStore(fileFallbackPath: string): Promise<AppStore> {
  const autoInit = isTrue(process.env.SQLSERVER_AUTO_INIT, true);
  const sqlConfigured = Boolean(process.env.SQLSERVER_HOST || process.env.SQLSERVER_DATABASE);

  if (autoInit) {
    const initScript = path.resolve(process.cwd(), 'scripts/init-sqlserver.ps1');
    runPowerShell(['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', initScript]);
  }

  const raw = runPowerShell(buildSqlServerArgs('load-state')).trim();
  const state = normalizeDatabaseShape(JSON.parse(raw) as Database);

  return new MemoryStore(
    state,
    async (nextState) => {
      const tempFile = path.join(os.tmpdir(), `attendance-sync-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
      await fs.writeFile(tempFile, JSON.stringify(nextState, null, 2), 'utf8');
      try {
        runPowerShell(buildSqlServerArgs('sync-database', tempFile));
      } finally {
        await fs.unlink(tempFile).catch(() => undefined);
      }
    },
    async () => {
      if (autoInit) {
        const initScript = path.resolve(process.cwd(), 'scripts/init-sqlserver.ps1');
        runPowerShell(['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', initScript]);
        const refreshed = runPowerShell(buildSqlServerArgs('load-state')).trim();
        return normalizeDatabaseShape(JSON.parse(refreshed) as Database);
      }

      const nextState = cloneSeedDatabase();
      const tempFile = path.join(os.tmpdir(), `attendance-reset-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
      await fs.writeFile(tempFile, JSON.stringify(nextState, null, 2), 'utf8');
      try {
        runPowerShell(buildSqlServerArgs('sync-database', tempFile));
      } finally {
        await fs.unlink(tempFile).catch(() => undefined);
      }
      return nextState;
    },
    createStatus({
      activeDriver: 'sqlserver',
      sqlServerConfigured: sqlConfigured,
      sqlServerAvailable: true,
      filePath: resolveWorkspacePath(fileFallbackPath)
    })
  );
}

export async function createStore(): Promise<AppStore> {
  const preferredDriver = (process.env.DB_DRIVER || 'file').toLowerCase() as StoreDriver;
  const fallbackToFile = isTrue(process.env.DB_FALLBACK_TO_FILE, true);
  const filePath = process.env.DEMO_DB_FILE || './data/demo-fallback.json';

  if (preferredDriver === 'sqlserver') {
    try {
      return await createSqlServerStore(filePath);
    } catch (error) {
      if (!fallbackToFile) {
        throw error;
      }

      const reason = error instanceof Error ? error.message : 'Unknown SQL Server connection error.';
      return createFileStore(
        filePath,
        createStatus({
          activeDriver: 'file',
          fallbackReason: reason,
          sqlServerConfigured: true,
          sqlServerAvailable: false,
          filePath: resolveWorkspacePath(filePath)
        })
      );
    }
  }

  return createFileStore(
    filePath,
    createStatus({
      activeDriver: 'file',
      sqlServerConfigured: false,
      sqlServerAvailable: false,
      filePath: resolveWorkspacePath(filePath)
    })
  );
}
