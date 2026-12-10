import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { createDbPool } from '../src/config/db.js';
import {
  createOrm,
  departmentMaster,
  roleMaster,
  userDepartmentMapping,
  userRoleMapping,
  users,
} from '../src/db/index.js';
import { hashPassword } from '../src/modules/auth/password.js';

const ROLES = [
  { role_name: 'ADMIN', role_desc: 'Administrator with full access' },
  { role_name: 'AGENT', role_desc: 'Agent handling customer calls and demos' },
];

const DEPARTMENTS = [
  { name: 'SALES', description: 'Sales inquiries and live product demos' },
  { name: 'FINANCE', description: 'Billing, invoices, and financial queries' },
  { name: 'IT', description: 'Technical support and IT operations' },
];

const SEED_USERS = [
  {
    email: 'admin@metayb.ai',
    password: process.env.SEED_ADMIN_PASSWORD || 'admin',
    roleName: 'ADMIN',
    departmentName: 'IT',
  },
  {
    email: 'agent@metayb.ai',
    password: process.env.SEED_AGENT_PASSWORD || 'welcome@123',
    roleName: 'AGENT',
    departmentName: 'SALES',
  },
  {
    email: 'finance.agent@metayb.ai',
    password: process.env.SEED_AGENT_PASSWORD || 'welcome@123',
    roleName: 'AGENT',
    departmentName: 'FINANCE',
  },
  {
    email: 'it.agent@metayb.ai',
    password: process.env.SEED_AGENT_PASSWORD || 'welcome@123',
    roleName: 'AGENT',
    departmentName: 'IT',
  },
];

async function syncSerialSequence(tx, tableName) {
  await tx.execute(sql`
    SELECT setval(
      seq,
      COALESCE((SELECT MAX(id) FROM ${sql.identifier(tableName)}), 1),
      EXISTS (SELECT 1 FROM ${sql.identifier(tableName)})
    )
    FROM (SELECT pg_get_serial_sequence(${tableName}, 'id') AS seq) s
    WHERE seq IS NOT NULL
  `);
}

async function ensureMasterRecord(tx, table, nameColumn, nameValue, values) {
  const [existing] = await tx
    .select()
    .from(table)
    .where(sql`lower(${nameColumn}) = lower(${nameValue})`)
    .limit(1);
  if (existing) return { record: existing, created: false };

  const [inserted] = await tx.insert(table).values(values).returning();
  return { record: inserted, created: true };
}

async function ensureMapping(tx, table, whereClause, values) {
  const [existing] = await tx.select().from(table).where(whereClause).limit(1);
  if (existing) return false;

  await tx.insert(table).values(values);
  return true;
}

async function seed() {
  const db = createDbPool();
  const orm = createOrm(db);

  try {
    await orm.transaction(async (tx) => {
      for (const tableName of [
        'role_master',
        'department_master',
        'user_role_mapping',
        'user_department_mapping',
      ]) {
        await syncSerialSequence(tx, tableName);
      }

      const roleMap = new Map();
      for (const role of ROLES) {
        const { record, created } = await ensureMasterRecord(
          tx,
          roleMaster,
          roleMaster.role_name,
          role.role_name,
          role,
        );
        roleMap.set(role.role_name, record);
        console.log(`${created ? 'Seeded' : 'Exists'} role: ${record.role_name} (id=${record.id})`);
      }

      const departmentMap = new Map();
      for (const dept of DEPARTMENTS) {
        const { record, created } = await ensureMasterRecord(
          tx,
          departmentMaster,
          departmentMaster.name,
          dept.name,
          dept,
        );
        departmentMap.set(dept.name, record);
        console.log(`${created ? 'Seeded' : 'Exists'} department: ${record.name} (id=${record.id})`);
      }

      for (const seedUser of SEED_USERS) {
        const email = seedUser.email.toLowerCase();
        let [user] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
        let createdUser = false;

        if (!user) {
          const passwordHash = await hashPassword(seedUser.password);
          [user] = await tx
            .insert(users)
            .values({ id: randomUUID(), email, password_hash: passwordHash })
            .returning();
          createdUser = true;
        }

        const role = roleMap.get(seedUser.roleName);
        const department = departmentMap.get(seedUser.departmentName);

        await ensureMapping(
          tx,
          userRoleMapping,
          and(eq(userRoleMapping.user_id, user.id), eq(userRoleMapping.role_id, role.id)),
          { user_id: user.id, role_id: role.id },
        );
        await ensureMapping(
          tx,
          userDepartmentMapping,
          and(
            eq(userDepartmentMapping.user_id, user.id),
            eq(userDepartmentMapping.department_id, department.id),
          ),
          { user_id: user.id, department_id: department.id },
        );

        console.log(
          `${createdUser ? 'Seeded' : 'Exists'} user: ${email} (${role.role_name} / ${department.name})`,
        );
      }
    });
  } finally {
    await db.end();
  }
}

seed().catch((error) => {
  console.error('Database seed failed:', error);
  process.exitCode = 1;
});
