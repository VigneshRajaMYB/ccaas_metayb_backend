import assert from 'node:assert/strict';
import test from 'node:test';
import { createAgentSchema, updateAgentSchema } from '../src/modules/agents/agents.schema.js';
import { createAgentsService } from '../src/modules/agents/agents.service.js';
import { verifyPassword } from '../src/modules/auth/password.js';

const ROLES = [
  { id: 1, name: 'ADMIN', description: 'Admin' },
  { id: 2, name: 'AGENT', description: 'Agent' },
];

const DEPTS = [
  { id: 1, name: 'SALES', description: 'Sales' },
  { id: 2, name: 'FINANCE', description: 'Finance' },
];

function createFakeRepo() {
  const rows = new Map();
  const activeCallIds = new Set();
  let seq = 0;

  return {
    rows,
    activeCallIds,
    async listOptions() {
      return { roles: ROLES.filter((r) => r.name === 'AGENT'), departments: DEPTS };
    },
    async findActiveRole(id) {
      return ROLES.find((r) => r.id === id) ?? null;
    },
    async findAgentRole() {
      return ROLES.find((r) => r.name === 'AGENT') ?? null;
    },
    async findActiveDepartment(id) {
      return DEPTS.find((d) => d.id === id) ?? null;
    },
    async listAgents() {
      return [...rows.values()].filter((row) => row.role === 'AGENT');
    },
    async getAgentById(id) {
      return rows.get(id) ?? null;
    },
    async createAgent({ email, passwordHash, roleId, departmentId, agentStatus }) {
      for (const row of rows.values()) {
        if (row.email === email) return null;
      }
      seq += 1;
      const id = `00000000-0000-4000-8000-00000000000${seq}`;
      const role = ROLES.find((r) => r.id === roleId);
      const dept = DEPTS.find((d) => d.id === departmentId);
      const record = {
        id,
        email,
        passwordHash,
        role: role.name,
        roleId: role.id,
        department: dept.name,
        departmentId: dept.id,
        agentStatus,
        agentLastSeenAt: null,
        createdAt: new Date().toISOString(),
      };
      rows.set(id, record);
      return record;
    },
    async updateAgent(id, { email, passwordHash, roleId, departmentId, agentStatus }) {
      const existing = rows.get(id);
      if (!existing) return { notFound: true };
      if (email !== undefined) {
        for (const other of rows.values()) {
          if (other.id !== id && other.email === email) return { emailConflict: true };
        }
      }
      const nextRole = roleId !== undefined ? ROLES.find((r) => r.id === roleId) : null;
      const nextDept = departmentId !== undefined ? DEPTS.find((d) => d.id === departmentId) : null;
      const updated = {
        ...existing,
        email: email ?? existing.email,
        passwordHash: passwordHash ?? existing.passwordHash,
        role: nextRole ? nextRole.name : existing.role,
        roleId: nextRole ? nextRole.id : existing.roleId,
        department: nextDept ? nextDept.name : existing.department,
        departmentId: nextDept ? nextDept.id : existing.departmentId,
        agentStatus: agentStatus ?? existing.agentStatus,
      };
      rows.set(id, updated);
      return { agent: updated };
    },
    async isAgentInActiveCall(id) {
      return activeCallIds.has(id);
    },
    async deleteAgent(id) {
      return rows.delete(id);
    },
  };
}

test('create and update schemas enforce password length and non-empty updates', () => {
  assert.equal(
    createAgentSchema.safeParse({
      email: 'new@metayb.ai',
      password: 'short',
      departmentId: 1,
    }).success,
    false,
  );
  assert.equal(
    createAgentSchema.safeParse({
      email: 'new@metayb.ai',
      password: 'StrongPassword1',
      departmentId: 1,
    }).success,
    true,
  );
  assert.equal(updateAgentSchema.safeParse({}).success, false);
  assert.equal(updateAgentSchema.safeParse({ agentStatus: 'ready' }).success, true);
});

test('agents service creates, hashes password, updates, and deletes AGENT accounts cleanly', async () => {
  const repo = createFakeRepo();
  const service = createAgentsService(repo);

  const created = await service.create({
    email: 'New.Agent@Metayb.ai',
    password: 'StrongPassword1',
    departmentId: 1,
  });

  assert.equal(created.email, 'new.agent@metayb.ai');
  assert.equal(created.role, 'AGENT');
  assert.equal(created.department, 'SALES');
  assert.equal(await verifyPassword('StrongPassword1', repo.rows.get(created.id).passwordHash), true);

  await assert.rejects(
    service.create({
      email: 'new.agent@metayb.ai',
      password: 'StrongPassword1',
      departmentId: 1,
    }),
    (err) => err.statusCode === 409,
  );

  const updated = await service.update(created.id, {
    departmentId: 2,
    agentStatus: 'ready',
    password: 'UpdatedPassword2',
  });
  assert.equal(updated.department, 'FINANCE');
  assert.equal(updated.agentStatus, 'ready');
  assert.equal(await verifyPassword('UpdatedPassword2', repo.rows.get(created.id).passwordHash), true);

  await service.remove(created.id, { requesterId: '99999999-9999-4999-8999-999999999999' });
  await assert.rejects(service.get(created.id), (err) => err.statusCode === 404);
});

test('agents service excludes ADMIN accounts and blocks deleting an agent in a live call', async () => {
  const repo = createFakeRepo();
  const service = createAgentsService(repo);

  const admin = await repo.createAgent({
    email: 'admin@metayb.ai',
    passwordHash: 'hash',
    roleId: 1,
    departmentId: 1,
    agentStatus: 'offline',
  });
  const agent = await service.create({
    email: 'agent@metayb.ai',
    password: 'StrongPassword1',
    departmentId: 1,
  });

  const listed = await service.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].email, 'agent@metayb.ai');

  await assert.rejects(
    service.create({
      email: 'other.admin@metayb.ai',
      password: 'StrongPassword1',
      roleId: 1,
      departmentId: 1,
    }),
    (err) => err.statusCode === 400,
  );

  await assert.rejects(service.get(admin.id), (err) => err.statusCode === 404);
  await assert.rejects(service.update(admin.id, { agentStatus: 'ready' }), (err) => err.statusCode === 404);
  await assert.rejects(service.remove(admin.id, { requesterId: 'other' }), (err) => err.statusCode === 404);

  repo.activeCallIds.add(agent.id);
  await assert.rejects(
    service.remove(agent.id, { requesterId: admin.id }),
    (err) => err.statusCode === 409,
  );
});
