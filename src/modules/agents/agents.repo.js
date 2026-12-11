import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import {
  createOrm,
  departmentMaster,
  knowledgeSources,
  liveSessions,
  products,
  refreshTokens,
  roleMaster,
  userDepartmentMapping,
  userRoleMapping,
  users,
} from '../../db/index.js';

function mapAccessByUser(rows, idKey, nameKey) {
  const byUser = new Map();
  for (const row of rows) {
    if (!byUser.has(row.userId)) {
      byUser.set(row.userId, { id: row[idKey], name: row[nameKey] ?? null });
    }
  }
  return byUser;
}

function formatAgentRow(user, role, department) {
  return {
    id: user.id,
    email: user.email,
    role: role?.name ? role.name.toUpperCase() : null,
    roleId: role?.id ?? null,
    department: department?.name ?? null,
    departmentId: department?.id ?? null,
    agentStatus: user.agent_status ?? 'offline',
    agentLastSeenAt: user.agent_last_seen_at ? user.agent_last_seen_at.toISOString() : null,
    createdAt: user.created_at.toISOString(),
  };
}

/**
 * Create a Drizzle repository for managing agents/users and their role/department mappings.
 */
export function createAgentsRepo(db) {
  const orm = createOrm(db);

  async function hydrateUsers(userRows) {
    if (!userRows.length) return [];
    const userIds = userRows.map((u) => u.id);

    const [roleRows, deptRows] = await Promise.all([
      orm
        .select({
          userId: userRoleMapping.user_id,
          roleId: roleMaster.id,
          roleName: roleMaster.role_name,
        })
        .from(userRoleMapping)
        .innerJoin(roleMaster, eq(roleMaster.id, userRoleMapping.role_id))
        .where(and(
          inArray(userRoleMapping.user_id, userIds),
          eq(userRoleMapping.active, true),
          eq(roleMaster.active, true),
        ))
        .orderBy(asc(userRoleMapping.id)),
      orm
        .select({
          userId: userDepartmentMapping.user_id,
          departmentId: departmentMaster.id,
          departmentName: departmentMaster.name,
        })
        .from(userDepartmentMapping)
        .innerJoin(departmentMaster, eq(departmentMaster.id, userDepartmentMapping.department_id))
        .where(and(
          inArray(userDepartmentMapping.user_id, userIds),
          eq(userDepartmentMapping.active, true),
          eq(departmentMaster.active, true),
        ))
        .orderBy(asc(userDepartmentMapping.id)),
    ]);

    const rolesByUser = mapAccessByUser(roleRows, 'roleId', 'roleName');
    const deptsByUser = mapAccessByUser(deptRows, 'departmentId', 'departmentName');

    return userRows.map((user) =>
      formatAgentRow(user, rolesByUser.get(user.id), deptsByUser.get(user.id)),
    );
  }

  return {
    async listOptions() {
      const [roles, departments] = await Promise.all([
        orm
          .select({
            id: roleMaster.id,
            name: roleMaster.role_name,
            description: roleMaster.role_desc,
          })
          .from(roleMaster)
          .where(eq(roleMaster.active, true))
          .orderBy(asc(roleMaster.id)),
        orm
          .select({
            id: departmentMaster.id,
            name: departmentMaster.name,
            description: departmentMaster.description,
          })
          .from(departmentMaster)
          .where(eq(departmentMaster.active, true))
          .orderBy(asc(departmentMaster.id)),
      ]);

      return {
        roles: roles
          .filter((r) => Boolean(r.name) && r.name.toUpperCase() === 'AGENT')
          .map((r) => ({
            id: r.id,
            name: r.name.toUpperCase(),
            description: r.description ?? null,
          })),
        departments: departments.filter((d) => Boolean(d.name)).map((d) => ({
          id: d.id,
          name: d.name,
          description: d.description ?? null,
        })),
      };
    },

    async findActiveRole(roleId) {
      const [role] = await orm
        .select({ id: roleMaster.id, name: roleMaster.role_name })
        .from(roleMaster)
        .where(and(eq(roleMaster.id, roleId), eq(roleMaster.active, true)))
        .limit(1);
      return role ?? null;
    },

    async findAgentRole() {
      const roles = await orm
        .select({ id: roleMaster.id, name: roleMaster.role_name })
        .from(roleMaster)
        .where(eq(roleMaster.active, true))
        .orderBy(asc(roleMaster.id));
      return roles.find((r) => String(r.name || '').toUpperCase() === 'AGENT') ?? null;
    },

    async findActiveDepartment(departmentId) {
      const [dept] = await orm
        .select({ id: departmentMaster.id, name: departmentMaster.name })
        .from(departmentMaster)
        .where(and(eq(departmentMaster.id, departmentId), eq(departmentMaster.active, true)))
        .limit(1);
      return dept ?? null;
    },

    async listAgents({ search, departmentId, status } = {}) {
      const userRows = await orm.select().from(users).orderBy(desc(users.created_at));
      const hydrated = await hydrateUsers(userRows);
      const needle = search ? search.toLowerCase() : '';

      return hydrated.filter((agent) => {
        if (agent.role !== 'AGENT') return false;
        if (needle && !agent.email.toLowerCase().includes(needle)) return false;
        if (departmentId !== undefined && agent.departmentId !== departmentId) return false;
        if (status !== undefined && agent.agentStatus !== status) return false;
        return true;
      });
    },

    async getAgentById(id) {
      const [user] = await orm.select().from(users).where(eq(users.id, id)).limit(1);
      if (!user) return null;
      const [hydrated] = await hydrateUsers([user]);
      return hydrated ?? null;
    },

    async createAgent({ email, passwordHash, roleId, departmentId, agentStatus }) {
      const id = await orm.transaction(async (tx) => {
        const now = new Date();
        const [created] = await tx
          .insert(users)
          .values({
            id: randomUUID(),
            email,
            password_hash: passwordHash,
            agent_status: agentStatus,
            agent_status_updated_at: now,
          })
          .onConflictDoNothing({ target: users.email })
          .returning({ id: users.id });

        if (!created) return null;

        await tx.insert(userRoleMapping).values({ user_id: created.id, role_id: roleId });
        await tx
          .insert(userDepartmentMapping)
          .values({ user_id: created.id, department_id: departmentId });

        return created.id;
      });

      return id ? this.getAgentById(id) : null;
    },

    async updateAgent(id, { email, passwordHash, roleId, departmentId, agentStatus }) {
      const result = await orm.transaction(async (tx) => {
        const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.id, id)).limit(1);
        if (!existing) return { notFound: true };

        if (email !== undefined) {
          const [conflict] = await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.email, email), ne(users.id, id)))
            .limit(1);
          if (conflict) return { emailConflict: true };
        }

        const updates = {};
        if (email !== undefined) updates.email = email;
        if (passwordHash !== undefined) updates.password_hash = passwordHash;
        if (agentStatus !== undefined) {
          updates.agent_status = agentStatus;
          updates.agent_status_updated_at = new Date();
        }

        if (Object.keys(updates).length) {
          await tx.update(users).set(updates).where(eq(users.id, id));
        }

        if (roleId !== undefined) {
          await tx.delete(userRoleMapping).where(eq(userRoleMapping.user_id, id));
          await tx.insert(userRoleMapping).values({ user_id: id, role_id: roleId });
        }

        if (departmentId !== undefined) {
          await tx.delete(userDepartmentMapping).where(eq(userDepartmentMapping.user_id, id));
          await tx
            .insert(userDepartmentMapping)
            .values({ user_id: id, department_id: departmentId });
        }

        return { updated: true };
      });

      if (result.notFound || result.emailConflict) return result;
      return { agent: await this.getAgentById(id) };
    },

    async isAgentInActiveCall(id) {
      const [row] = await orm
        .select({ id: liveSessions.id })
        .from(liveSessions)
        .where(and(eq(liveSessions.human_agent_id, id), eq(liveSessions.status, 'human_joined')))
        .limit(1);
      return Boolean(row);
    },

    async deleteAgent(id) {
      return orm.transaction(async (tx) => {
        await tx
          .update(knowledgeSources)
          .set({ created_by: null })
          .where(eq(knowledgeSources.created_by, id));
        await tx.update(products).set({ created_by: null }).where(eq(products.created_by, id));
        await tx
          .update(liveSessions)
          .set({ human_agent_id: null })
          .where(eq(liveSessions.human_agent_id, id));
        await tx.delete(refreshTokens).where(eq(refreshTokens.user_id, id));
        await tx.delete(userRoleMapping).where(eq(userRoleMapping.user_id, id));
        await tx.delete(userDepartmentMapping).where(eq(userDepartmentMapping.user_id, id));

        const deleted = await tx
          .delete(users)
          .where(eq(users.id, id))
          .returning({ id: users.id });
        return deleted.length > 0;
      });
    },
  };
}
