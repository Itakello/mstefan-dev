import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-sqlite'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`projects\` ADD \`experience_branch\` text;`)
  await db.run(sql`ALTER TABLE \`projects\` ADD \`timeline_date\` text;`)
  await db.run(sql`ALTER TABLE \`_projects_v\` ADD \`version_experience_branch\` text;`)
  await db.run(sql`ALTER TABLE \`_projects_v\` ADD \`version_timeline_date\` text;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.run(sql`ALTER TABLE \`projects\` DROP COLUMN \`experience_branch\`;`)
  await db.run(sql`ALTER TABLE \`projects\` DROP COLUMN \`timeline_date\`;`)
  await db.run(sql`ALTER TABLE \`_projects_v\` DROP COLUMN \`version_experience_branch\`;`)
  await db.run(sql`ALTER TABLE \`_projects_v\` DROP COLUMN \`version_timeline_date\`;`)
}
