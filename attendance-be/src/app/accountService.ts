import { sendAccountCreatedEmail } from './mailer';
import { ensurePasswordHash } from './passwordSecurity';
import { AppStore, AuthUser, User } from './types';
import { appendAudit, nextId, summarizeEntityChange } from './logic';
import { assert } from './errors';

export type AccountPayload = {
  username: string;
  password?: string;
  fullName: string;
  role: User['role'];
  status: User['status'];
  employeeId: number | null;
};

function buildRoleAssignment(actor: AuthUser, payload: AccountPayload, previousRole?: User['role']) {
  return {
    assignedRole: payload.role,
    assignedByUserId: actor.userId,
    assignedByUsername: actor.username,
    assignedByRole: actor.role,
    assignmentMode: previousRole ? 'ACCOUNT_UPDATE' : 'ACCOUNT_CREATE',
    previousRole: previousRole ?? null,
    employeeLink: payload.employeeId ?? null,
    rationale: previousRole && previousRole !== payload.role
      ? `Role changed from ${previousRole} to ${payload.role} by ${actor.username}`
      : `Role ${payload.role} confirmed by ${actor.username}`
  };
}

export async function createAccount(store: AppStore, actor: AuthUser, payload: AccountPayload) {
  const db = store.get();
  const passwordHash = await ensurePasswordHash(payload.password ?? '', 'password');
  const account: User = {
    id: nextId(db.users),
    username: payload.username,
    password: passwordHash,
    fullName: payload.fullName,
    role: payload.role,
    status: payload.status,
    employeeId: payload.employeeId ?? undefined,
    failedLoginAttempts: 0,
    lockoutUntil: null,
    loginWindowStartedAt: null,
    loginAttemptCount: 0
  };
  db.users.push(account);

  const linkedEmployee = account.employeeId ? db.employees.find((item) => item.id === account.employeeId) ?? null : null;
  const mailResult = linkedEmployee?.email
    ? await sendAccountCreatedEmail({
        to: linkedEmployee.email,
        fullName: linkedEmployee.fullName || account.fullName,
        username: account.username,
        role: account.role
      })
    : { enabled: false, previewOnly: true, deliveryMode: 'disabled' as const, sent: false, failureReason: 'disabled' as const };

  appendAudit(db, actor, 'ACCOUNT', account.id, 'CREATE', `Created account ${account.username}`, {
    username: account.username,
    status: account.status,
    employeeId: account.employeeId ?? null,
    notificationEmail: linkedEmployee?.email ?? null,
    mailSent: mailResult.sent,
    mailDeliveryMode: mailResult.deliveryMode,
    mailFailureReason: mailResult.failureReason ?? null,
    roleAssignment: buildRoleAssignment(actor, payload)
  });
  await store.save();

  return { account, mailResult };
}

export async function updateAccount(store: AppStore, actor: AuthUser, account: User, payload: AccountPayload) {
  assert(!(actor.userId === account.id && payload.role !== 'ADMIN'), 409, 'Admin cannot remove their own admin role.');
  const db = store.get();
  const before = { username: account.username, fullName: account.fullName, role: account.role, status: account.status, employeeId: account.employeeId ?? null };

  account.username = payload.username;
  if (payload.password !== undefined) {
    account.password = await ensurePasswordHash(payload.password, 'password');
  }
  account.fullName = payload.fullName;
  account.role = payload.role;
  account.status = payload.status;
  account.employeeId = payload.employeeId ?? undefined;

  appendAudit(db, actor, 'ACCOUNT', account.id, 'UPDATE', `Updated account ${account.username}`, {
    ...summarizeEntityChange(before, { username: account.username, fullName: account.fullName, role: account.role, status: account.status, employeeId: account.employeeId ?? null }),
    roleAssignment: buildRoleAssignment(actor, payload, before.role)
  });
  await store.save();

  return account;
}
