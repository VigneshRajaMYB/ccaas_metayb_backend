import { hashPassword } from '../auth/password.js';

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

/**
 * Create the admin agent-management service (CRUD strictly for AGENT accounts).
 */
export function createAgentsService(repo) {
  async function resolveAgentRole(roleId) {
    if (roleId !== undefined) {
      const targetRole = await repo.findActiveRole(roleId);
      if (!targetRole || String(targetRole.name || '').toUpperCase() !== 'AGENT') {
        throw httpError(400, 'Selected role must be an active AGENT role');
      }
      return targetRole;
    }

    const agentRole = await repo.findAgentRole();
    if (!agentRole) throw httpError(500, 'Active AGENT role is not configured');
    return agentRole;
  }

  async function assertValidDepartment(departmentId) {
    if (departmentId === undefined) return;
    const targetDept = await repo.findActiveDepartment(departmentId);
    if (!targetDept) throw httpError(400, 'Selected department does not exist or is inactive');
  }

  async function requireExistingAgent(id) {
    const existing = await repo.getAgentById(id);
    if (!existing || existing.role !== 'AGENT') {
      throw httpError(404, 'Agent not found');
    }
    return existing;
  }

  return {
    async listOptions() {
      return repo.listOptions();
    },

    async list(filters) {
      return repo.listAgents(filters);
    },

    async get(id) {
      return requireExistingAgent(id);
    },

    async create({ email, password, roleId, departmentId, agentStatus = 'offline' }) {
      const agentRole = await resolveAgentRole(roleId);
      await assertValidDepartment(departmentId);
      const passwordHash = await hashPassword(password);
      const agent = await repo.createAgent({
        email: email.toLowerCase(),
        passwordHash,
        roleId: agentRole.id,
        departmentId,
        agentStatus,
      });

      if (!agent) throw httpError(409, 'Email is already registered');
      return agent;
    },

    async update(id, { email, password, roleId, departmentId, agentStatus }) {
      await requireExistingAgent(id);
      if (roleId !== undefined) await resolveAgentRole(roleId);
      await assertValidDepartment(departmentId);

      const passwordHash = password ? await hashPassword(password) : undefined;
      const result = await repo.updateAgent(id, {
        email: email ? email.toLowerCase() : undefined,
        passwordHash,
        roleId,
        departmentId,
        agentStatus,
      });

      if (result.notFound) throw httpError(404, 'Agent not found');
      if (result.emailConflict) throw httpError(409, 'Email is already registered');
      return result.agent;
    },

    async remove(id, { requesterId } = {}) {
      if (requesterId && id === requesterId) {
        throw httpError(409, 'You cannot delete your own account');
      }
      await requireExistingAgent(id);
      if (await repo.isAgentInActiveCall(id)) {
        throw httpError(409, 'Cannot delete an agent who is currently in a live call');
      }
      const deleted = await repo.deleteAgent(id);
      if (!deleted) throw httpError(404, 'Agent not found');
    },
  };
}
