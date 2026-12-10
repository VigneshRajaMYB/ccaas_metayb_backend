import { relations } from 'drizzle-orm';
import { boolean, integer, pgTable, serial, text, timestamp, uuid, varchar, vector } from 'drizzle-orm/pg-core';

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

export const usersRelations = relations(users, ({ many }) => ({
  roleMappings: many(userRoleMapping),
  departmentMappings: many(userDepartmentMapping),
}));

export const roleMasterRelations = relations(roleMaster, ({ many }) => ({
  userMappings: many(userRoleMapping),
}));

export const departmentMasterRelations = relations(departmentMaster, ({ many }) => ({
  userMappings: many(userDepartmentMapping),
}));

export const userRoleMappingRelations = relations(userRoleMapping, ({ one }) => ({
  user: one(users, { fields: [userRoleMapping.user_id], references: [users.id] }),
  role: one(roleMaster, { fields: [userRoleMapping.role_id], references: [roleMaster.id] }),
}));

export const userDepartmentMappingRelations = relations(userDepartmentMapping, ({ one }) => ({
  user: one(users, { fields: [userDepartmentMapping.user_id], references: [users.id] }),
  department: one(departmentMaster, { fields: [userDepartmentMapping.department_id], references: [departmentMaster.id] }),
}));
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

export const knowledgeSources = pgTable('knowledge_sources', {
  id: uuid('id').primaryKey(),
  department_id: integer('department_id').notNull().references(() => departmentMaster.id),
  created_by: uuid('created_by').references(() => users.id),
  root_url: text('root_url').notNull(),
  status: varchar('status', { length: 32 }).notNull().default('pending'),
  max_pages: integer('max_pages').notNull().default(50),
  max_depth: integer('max_depth').notNull().default(2),
  pages_crawled: integer('pages_crawled').notNull().default(0),
  chunks_count: integer('chunks_count').notNull().default(0),
  error_message: text('error_message'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const knowledgeChunks = pgTable('knowledge_chunks', {
  id: uuid('id').primaryKey(),
  source_id: uuid('source_id').notNull().references(() => knowledgeSources.id, { onDelete: 'cascade' }),
  department_id: integer('department_id').notNull().references(() => departmentMaster.id),
  page_url: text('page_url').notNull(),
  page_title: varchar('page_title', { length: 500 }),
  chunk_index: integer('chunk_index').notNull(),
  content: text('content').notNull(),
  token_estimate: integer('token_estimate').notNull(),
  embedding: vector('embedding', { dimensions: 384 }).notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const knowledgeSourcesRelations = relations(knowledgeSources, ({ one, many }) => ({
  department: one(departmentMaster, {
    fields: [knowledgeSources.department_id],
    references: [departmentMaster.id],
  }),
  creator: one(users, {
    fields: [knowledgeSources.created_by],
    references: [users.id],
  }),
  chunks: many(knowledgeChunks),
}));

export const knowledgeChunksRelations = relations(knowledgeChunks, ({ one }) => ({
  source: one(knowledgeSources, {
    fields: [knowledgeChunks.source_id],
    references: [knowledgeSources.id],
  }),
  department: one(departmentMaster, {
    fields: [knowledgeChunks.department_id],
    references: [departmentMaster.id],
  }),
}));
