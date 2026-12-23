import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`CREATE TABLE \`projects_preview_urls\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`url\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`projects_preview_urls_order_idx\` ON \`projects_preview_urls\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`projects_preview_urls_parent_id_idx\` ON \`projects_preview_urls\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`projects_preview_images\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`url\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`projects_preview_images_order_idx\` ON \`projects_preview_images\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`projects_preview_images_parent_id_idx\` ON \`projects_preview_images\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`projects_preview_images_locales\` (
    \`label\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` text NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`projects_preview_images\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`projects_preview_images_locales_locale_parent_id_unique\` ON \`projects_preview_images_locales\` (\`_locale\`,\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`projects_technologies\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`technology_id\` integer,
    \`importance\` text DEFAULT 'primary',
    FOREIGN KEY (\`technology_id\`) REFERENCES \`technologies\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`projects_technologies_order_idx\` ON \`projects_technologies\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`projects_technologies_parent_id_idx\` ON \`projects_technologies\` (\`_parent_id\`);`)
  await db.run(sql`CREATE INDEX \`projects_technologies_technology_idx\` ON \`projects_technologies\` (\`technology_id\`);`)
  await db.run(sql`CREATE TABLE \`projects\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`title\` text,
    \`slug\` text,
    \`source_id\` text,
    \`type\` text,
    \`year\` text,
    \`url\` text,
    \`website_url\` text,
    \`publication_url\` text,
    \`paper_url\` text,
    \`slides_url\` text,
    \`slides_preview_url\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`_status\` text DEFAULT 'draft'
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`projects_slug_idx\` ON \`projects\` (\`slug\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`projects_source_id_idx\` ON \`projects\` (\`source_id\`);`)
  await db.run(sql`CREATE INDEX \`projects_updated_at_idx\` ON \`projects\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`projects_created_at_idx\` ON \`projects\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`projects__status_idx\` ON \`projects\` (\`_status\`);`)
  await db.run(sql`CREATE TABLE \`projects_locales\` (
    \`summary\` text,
    \`short_summary\` text,
    \`publication\` text,
    \`article_url\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`projects_locales_locale_parent_id_unique\` ON \`projects_locales\` (\`_locale\`,\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`_projects_v_version_preview_urls\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`url\` text,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_projects_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_projects_v_version_preview_urls_order_idx\` ON \`_projects_v_version_preview_urls\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_version_preview_urls_parent_id_idx\` ON \`_projects_v_version_preview_urls\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`_projects_v_version_preview_images\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`url\` text,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_projects_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_projects_v_version_preview_images_order_idx\` ON \`_projects_v_version_preview_images\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_version_preview_images_parent_id_idx\` ON \`_projects_v_version_preview_images\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`_projects_v_version_preview_images_locales\` (
    \`label\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_projects_v_version_preview_images\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`_projects_v_version_preview_images_locales_locale_parent_id_\` ON \`_projects_v_version_preview_images_locales\` (\`_locale\`,\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`_projects_v_version_technologies\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`technology_id\` integer,
    \`importance\` text DEFAULT 'primary',
    \`_uuid\` text,
    FOREIGN KEY (\`technology_id\`) REFERENCES \`technologies\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_projects_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_projects_v_version_technologies_order_idx\` ON \`_projects_v_version_technologies\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_version_technologies_parent_id_idx\` ON \`_projects_v_version_technologies\` (\`_parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_version_technologies_technology_idx\` ON \`_projects_v_version_technologies\` (\`technology_id\`);`)
  await db.run(sql`CREATE TABLE \`_projects_v\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`parent_id\` integer,
    \`version_title\` text,
    \`version_slug\` text,
    \`version_source_id\` text,
    \`version_type\` text,
    \`version_year\` text,
    \`version_url\` text,
    \`version_website_url\` text,
    \`version_publication_url\` text,
    \`version_paper_url\` text,
    \`version_slides_url\` text,
    \`version_slides_preview_url\` text,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`version__status\` text DEFAULT 'draft',
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`snapshot\` integer,
    \`published_locale\` text,
    \`latest\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`_projects_v_parent_idx\` ON \`_projects_v\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_version_version_slug_idx\` ON \`_projects_v\` (\`version_slug\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_version_version_source_id_idx\` ON \`_projects_v\` (\`version_source_id\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_version_version_updated_at_idx\` ON \`_projects_v\` (\`version_updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_version_version_created_at_idx\` ON \`_projects_v\` (\`version_created_at\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_version_version__status_idx\` ON \`_projects_v\` (\`version__status\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_created_at_idx\` ON \`_projects_v\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_updated_at_idx\` ON \`_projects_v\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_snapshot_idx\` ON \`_projects_v\` (\`snapshot\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_published_locale_idx\` ON \`_projects_v\` (\`published_locale\`);`)
  await db.run(sql`CREATE INDEX \`_projects_v_latest_idx\` ON \`_projects_v\` (\`latest\`);`)
  await db.run(sql`CREATE TABLE \`_projects_v_locales\` (
    \`version_summary\` text,
    \`version_short_summary\` text,
    \`version_publication\` text,
    \`version_article_url\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`_locale\` text NOT NULL,
    \`_parent_id\` integer NOT NULL,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_projects_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`_projects_v_locales_locale_parent_id_unique\` ON \`_projects_v_locales\` (\`_locale\`,\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`technologies_aliases\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` text PRIMARY KEY NOT NULL,
    \`value\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`technologies\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`technologies_aliases_order_idx\` ON \`technologies_aliases\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`technologies_aliases_parent_id_idx\` ON \`technologies_aliases\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`technologies_domains\` (
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`value\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`technologies\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`technologies_domains_order_idx\` ON \`technologies_domains\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`technologies_domains_parent_idx\` ON \`technologies_domains\` (\`parent_id\`);`)
  await db.run(sql`CREATE TABLE \`technologies\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`name\` text,
    \`slug\` text,
    \`source_id\` text,
    \`category\` text,
    \`icon_key\` text,
    \`proficiency\` text,
    \`website_url\` text,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`_status\` text DEFAULT 'draft'
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`technologies_name_idx\` ON \`technologies\` (\`name\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`technologies_slug_idx\` ON \`technologies\` (\`slug\`);`)
  await db.run(sql`CREATE UNIQUE INDEX \`technologies_source_id_idx\` ON \`technologies\` (\`source_id\`);`)
  await db.run(sql`CREATE INDEX \`technologies_updated_at_idx\` ON \`technologies\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`technologies_created_at_idx\` ON \`technologies\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`technologies__status_idx\` ON \`technologies\` (\`_status\`);`)
  await db.run(sql`CREATE TABLE \`_technologies_v_version_aliases\` (
    \`_order\` integer NOT NULL,
    \`_parent_id\` integer NOT NULL,
    \`id\` integer PRIMARY KEY NOT NULL,
    \`value\` text,
    \`_uuid\` text,
    FOREIGN KEY (\`_parent_id\`) REFERENCES \`_technologies_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_aliases_order_idx\` ON \`_technologies_v_version_aliases\` (\`_order\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_aliases_parent_id_idx\` ON \`_technologies_v_version_aliases\` (\`_parent_id\`);`)
  await db.run(sql`CREATE TABLE \`_technologies_v_version_domains\` (
    \`order\` integer NOT NULL,
    \`parent_id\` integer NOT NULL,
    \`value\` text,
    \`id\` integer PRIMARY KEY NOT NULL,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`_technologies_v\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_domains_order_idx\` ON \`_technologies_v_version_domains\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_domains_parent_idx\` ON \`_technologies_v_version_domains\` (\`parent_id\`);`)
  await db.run(sql`CREATE TABLE \`_technologies_v\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`parent_id\` integer,
    \`version_name\` text,
    \`version_slug\` text,
    \`version_source_id\` text,
    \`version_category\` text,
    \`version_icon_key\` text,
    \`version_proficiency\` text,
    \`version_website_url\` text,
    \`version_updated_at\` text,
    \`version_created_at\` text,
    \`version__status\` text DEFAULT 'draft',
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`snapshot\` integer,
    \`published_locale\` text,
    \`latest\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`technologies\`(\`id\`) ON UPDATE no action ON DELETE set null
  );
  `)
  await db.run(sql`CREATE INDEX \`_technologies_v_parent_idx\` ON \`_technologies_v\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_version_name_idx\` ON \`_technologies_v\` (\`version_name\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_version_slug_idx\` ON \`_technologies_v\` (\`version_slug\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_version_source_id_idx\` ON \`_technologies_v\` (\`version_source_id\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_version_updated_at_idx\` ON \`_technologies_v\` (\`version_updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_version_created_at_idx\` ON \`_technologies_v\` (\`version_created_at\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_version_version__status_idx\` ON \`_technologies_v\` (\`version__status\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_created_at_idx\` ON \`_technologies_v\` (\`created_at\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_updated_at_idx\` ON \`_technologies_v\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_snapshot_idx\` ON \`_technologies_v\` (\`snapshot\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_published_locale_idx\` ON \`_technologies_v\` (\`published_locale\`);`)
  await db.run(sql`CREATE INDEX \`_technologies_v_latest_idx\` ON \`_technologies_v\` (\`latest\`);`)
  await db.run(sql`CREATE TABLE \`repository_suggestions\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`repository\` text NOT NULL,
    \`title\` text NOT NULL,
    \`language\` text,
    \`year\` text,
    \`status\` text DEFAULT 'pending' NOT NULL,
    \`evidence\` text NOT NULL,
    \`updated_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
    \`created_at\` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
  );
  `)
  await db.run(sql`CREATE UNIQUE INDEX \`repository_suggestions_repository_idx\` ON \`repository_suggestions\` (\`repository\`);`)
  await db.run(sql`CREATE INDEX \`repository_suggestions_updated_at_idx\` ON \`repository_suggestions\` (\`updated_at\`);`)
  await db.run(sql`CREATE INDEX \`repository_suggestions_created_at_idx\` ON \`repository_suggestions\` (\`created_at\`);`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`projects_id\` integer REFERENCES projects(id);`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`technologies_id\` integer REFERENCES technologies(id);`)
  await db.run(sql`ALTER TABLE \`payload_locked_documents_rels\` ADD \`repository_suggestions_id\` integer REFERENCES repository_suggestions(id);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_projects_id_idx\` ON \`payload_locked_documents_rels\` (\`projects_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_technologies_id_idx\` ON \`payload_locked_documents_rels\` (\`technologies_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_repository_suggestions_id_idx\` ON \`payload_locked_documents_rels\` (\`repository_suggestions_id\`);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.run(sql`DELETE FROM payload_locked_documents WHERE id IN (
    SELECT parent_id FROM payload_locked_documents_rels
    WHERE projects_id IS NOT NULL OR technologies_id IS NOT NULL OR repository_suggestions_id IS NOT NULL
  );`)
  await db.run(sql`CREATE TABLE \`__new_payload_locked_documents_rels\` (
    \`id\` integer PRIMARY KEY NOT NULL,
    \`order\` integer,
    \`parent_id\` integer NOT NULL,
    \`path\` text NOT NULL,
    \`users_id\` integer,
    \`media_id\` integer,
    \`documents_id\` integer,
    FOREIGN KEY (\`parent_id\`) REFERENCES \`payload_locked_documents\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`users_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`media_id\`) REFERENCES \`media\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`documents_id\`) REFERENCES \`documents\`(\`id\`) ON UPDATE no action ON DELETE cascade
  );
  `)
  await db.run(sql`INSERT INTO \`__new_payload_locked_documents_rels\`("id", "order", "parent_id", "path", "users_id", "media_id", "documents_id") SELECT "id", "order", "parent_id", "path", "users_id", "media_id", "documents_id" FROM \`payload_locked_documents_rels\`;`)
  await db.run(sql`DROP TABLE \`payload_locked_documents_rels\`;`)
  await db.run(sql`ALTER TABLE \`__new_payload_locked_documents_rels\` RENAME TO \`payload_locked_documents_rels\`;`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_order_idx\` ON \`payload_locked_documents_rels\` (\`order\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_parent_idx\` ON \`payload_locked_documents_rels\` (\`parent_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_path_idx\` ON \`payload_locked_documents_rels\` (\`path\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_users_id_idx\` ON \`payload_locked_documents_rels\` (\`users_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_media_id_idx\` ON \`payload_locked_documents_rels\` (\`media_id\`);`)
  await db.run(sql`CREATE INDEX \`payload_locked_documents_rels_documents_id_idx\` ON \`payload_locked_documents_rels\` (\`documents_id\`);`)
  await db.run(sql`DROP TABLE \`_projects_v_version_preview_images_locales\`;`)
  await db.run(sql`DROP TABLE \`_projects_v_version_preview_images\`;`)
  await db.run(sql`DROP TABLE \`_projects_v_version_preview_urls\`;`)
  await db.run(sql`DROP TABLE \`_projects_v_version_technologies\`;`)
  await db.run(sql`DROP TABLE \`_projects_v_locales\`;`)
  await db.run(sql`DROP TABLE \`_projects_v\`;`)
  await db.run(sql`DROP TABLE \`projects_preview_images_locales\`;`)
  await db.run(sql`DROP TABLE \`projects_preview_images\`;`)
  await db.run(sql`DROP TABLE \`projects_preview_urls\`;`)
  await db.run(sql`DROP TABLE \`projects_technologies\`;`)
  await db.run(sql`DROP TABLE \`projects_locales\`;`)
  await db.run(sql`DROP TABLE \`projects\`;`)
  await db.run(sql`DROP TABLE \`_technologies_v_version_aliases\`;`)
  await db.run(sql`DROP TABLE \`_technologies_v_version_domains\`;`)
  await db.run(sql`DROP TABLE \`_technologies_v\`;`)
  await db.run(sql`DROP TABLE \`technologies_aliases\`;`)
  await db.run(sql`DROP TABLE \`technologies_domains\`;`)
  await db.run(sql`DROP TABLE \`technologies\`;`)
  await db.run(sql`DROP TABLE \`repository_suggestions\`;`)
}
