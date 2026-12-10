import { boolean, integer, pgTable, serial, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  password_hash: text('password_hash').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const roleMaster = pgTable('role_master', {
  id: serial('id').primaryKey(),
  role_name: varchar('role_name', { length: 255 }),
  role_desc: varchar('role_desc', { length: 500 }),
  active: boolean('active').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const departmentMaster = pgTable('department_master', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 255 }),
  description: varchar('description', { length: 500 }),
  active: boolean('active').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userRoleMapping = pgTable('user_role_mapping', {
  id: serial('id').primaryKey(),
  user_id: uuid('user_id').notNull().references(() => users.id),
  role_id: integer('role_id').notNull().references(() => roleMaster.id),
  active: boolean('active').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userDepartmentMapping = pgTable('user_department_mapping', {
  id: serial('id').primaryKey(),
  user_id: uuid('user_id').notNull().references(() => users.id),
  department_id: integer('department_id').notNull().references(() => departmentMaster.id),
  active: boolean('active').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const revokedTokens = pgTable('revoked_tokens', {
  jti: uuid('jti').primaryKey(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const refreshTokens = pgTable('refresh_tokens', {
  jti: uuid('jti').primaryKey(),
  user_id: uuid('user_id').notNull().references(() => users.id),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  revoked_at: timestamp('revoked_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
