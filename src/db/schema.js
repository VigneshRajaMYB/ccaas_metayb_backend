import { relations, sql } from 'drizzle-orm';
import { boolean, index, integer, numeric, pgTable, serial, text, timestamp, uniqueIndex, uuid, varchar, vector } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  password_hash: text('password_hash').notNull(),
  // Live demo handover availability: 'ready' | 'busy' | 'offline'.
  agent_status: varchar('agent_status', { length: 20 }).notNull().default('offline'),
  agent_status_updated_at: timestamp('agent_status_updated_at', { withTimezone: true }).notNull().defaultNow(),
  agent_last_seen_at: timestamp('agent_last_seen_at', { withTimezone: true }),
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
  department_id: integer('department_id').references(() => departmentMaster.id),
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
  department_id: integer('department_id').references(() => departmentMaster.id),
  page_url: text('page_url').notNull(),
  page_title: varchar('page_title', { length: 500 }),
  chunk_index: integer('chunk_index').notNull(),
  content: text('content').notNull(),
  token_estimate: integer('token_estimate').notNull(),
  embedding: vector('embedding', { dimensions: 384 }).notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const knowledgePages = pgTable('knowledge_pages', {
  id: uuid('id').primaryKey(),
  source_id: uuid('source_id').notNull().references(() => knowledgeSources.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  title: varchar('title', { length: 500 }),
  content: text('content').notNull(),
  depth: integer('depth').notNull().default(0),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('knowledge_pages_source_url_idx').on(table.source_id, table.url),
]);

export const products = pgTable('products', {
  id: uuid('id').primaryKey(),
  name: varchar('name', { length: 200 }).notNull(),
  description: text('description'),
  website_url: text('website_url').notNull(),
  demo_auth_required: boolean('demo_auth_required').notNull().default(false),
  demo_login_url: text('demo_login_url'),
  demo_auth_email: varchar('demo_auth_email', { length: 254 }),
  demo_auth_password_encrypted: text('demo_auth_password_encrypted'),
  knowledge_source_id: uuid('knowledge_source_id').references(() => knowledgeSources.id, { onDelete: 'set null' }),
  created_by: uuid('created_by').references(() => users.id),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('products_name_lower_idx').on(sql`lower(${table.name})`),
  index('products_knowledge_source_idx').on(table.knowledge_source_id),
]);

export const demoBookings = pgTable('demo_bookings', {
  id: uuid('id').primaryKey(),
  product_id: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 120 }).notNull(),
  email: varchar('email', { length: 254 }).notNull(),
  phone: varchar('phone', { length: 40 }),
  preferred_at: timestamp('preferred_at', { withTimezone: true }).notNull(),
  timezone: varchar('timezone', { length: 64 }),
  notes: text('notes'),
  status: varchar('status', { length: 20 }).notNull().default('new'),
  confirmation_sent_at: timestamp('confirmation_sent_at', { withTimezone: true }),
  reminder_sent_at: timestamp('reminder_sent_at', { withTimezone: true }),
  reminder_attempts: integer('reminder_attempts').notNull().default(0),
  reminder_error: text('reminder_error'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('demo_bookings_product_idx').on(table.product_id),
  index('demo_bookings_preferred_idx').on(table.preferred_at),
]);

export const liveSessions = pgTable('live_sessions', {
  id: uuid('id').primaryKey(),
  product_id: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  room_name: varchar('room_name', { length: 100 }).notNull().unique(),
  visitor_name: varchar('visitor_name', { length: 120 }).notNull(),
  visitor_email: varchar('visitor_email', { length: 254 }),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  human_request_reason: varchar('human_request_reason', { length: 300 }),
  human_requested_at: timestamp('human_requested_at', { withTimezone: true }),
  human_agent_id: uuid('human_agent_id').references(() => users.id),
  human_joined_at: timestamp('human_joined_at', { withTimezone: true }),
  human_last_seen_at: timestamp('human_last_seen_at', { withTimezone: true }),
  department_id: integer('department_id').references(() => departmentMaster.id),
  started_at: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  ended_at: timestamp('ended_at', { withTimezone: true }),
}, (table) => [
  index('live_sessions_status_idx').on(table.status),
  index('live_sessions_department_status_idx').on(table.department_id, table.status),
  index('live_sessions_human_agent_idx').on(table.human_agent_id, table.status),
]);

// One row per question a visitor asked the agent, so departments can see where
// the agent is strong (regular "define/explain" questions) and where it struggles
// (low-confidence matches, or an explicit human handover).
export const questionAnalytics = pgTable('question_analytics', {
  id: uuid('id').primaryKey(),
  channel: varchar('channel', { length: 20 }).notNull().default('api'),
  live_session_id: uuid('live_session_id').references(() => liveSessions.id, { onDelete: 'set null' }),
  product_id: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
  department_id: integer('department_id').references(() => departmentMaster.id),
  question: text('question').notNull(),
  category: varchar('category', { length: 40 }).notNull().default('general'),
  was_answered: boolean('was_answered').notNull().default(true),
  needs_review: boolean('needs_review').notNull().default(false),
  knowledge_searched: boolean('knowledge_searched').notNull().default(true),
  top_similarity: numeric('top_similarity', { precision: 5, scale: 4 }),
  match_count: integer('match_count').notNull().default(0),
  answer_snippet: text('answer_snippet'),
  asked_by: varchar('asked_by', { length: 120 }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('question_analytics_channel_idx').on(table.channel),
  index('question_analytics_department_idx').on(table.department_id),
  index('question_analytics_product_idx').on(table.product_id),
  index('question_analytics_category_idx').on(table.category),
  index('question_analytics_needs_review_idx').on(table.needs_review),
  index('question_analytics_created_idx').on(table.created_at),
  index('question_analytics_live_session_idx').on(table.live_session_id),
]);

export const questionAnalyticsRelations = relations(questionAnalytics, ({ one }) => ({
  liveSession: one(liveSessions, {
    fields: [questionAnalytics.live_session_id],
    references: [liveSessions.id],
  }),
  product: one(products, {
    fields: [questionAnalytics.product_id],
    references: [products.id],
  }),
  department: one(departmentMaster, {
    fields: [questionAnalytics.department_id],
    references: [departmentMaster.id],
  }),
}));

export const productsRelations = relations(products, ({ one }) => ({
  source: one(knowledgeSources, {
    fields: [products.knowledge_source_id],
    references: [knowledgeSources.id],
  }),
  creator: one(users, {
    fields: [products.created_by],
    references: [users.id],
  }),
}));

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
