import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import {
  BriefSchema,
  IntakeSessionSchema,
  ProjectListItemSchema,
  ProjectSchema,
  type Brief,
  type IntakeSession,
  type Project,
  type ProjectListItem,
} from "@/lib/schemas";

const dataDirectory = path.join(process.cwd(), "data");
const databasePath = path.join(dataDirectory, "radar.db");

fs.mkdirSync(dataDirectory, { recursive: true });

const database = new Database(databasePath);

database.pragma("journal_mode = WAL");
database.exec(`
  CREATE TABLE IF NOT EXISTS Project (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS Brief (
    projectId TEXT PRIMARY KEY,
    product TEXT NOT NULL,
    problem TEXT NOT NULL,
    segment TEXT NOT NULL,
    market TEXT NOT NULL,
    researchQuestion TEXT NOT NULL,
    ownValueProp TEXT,
    ownPricing TEXT,
    dimensions TEXT NOT NULL,
    qa TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS IntakeSession (
    projectId TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    payload TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS Competitor (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    name TEXT NOT NULL,
    website TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS Page (
    id TEXT PRIMARY KEY,
    competitorId TEXT NOT NULL,
    url TEXT NOT NULL,
    markdown TEXT NOT NULL,
    fetchedAt TEXT NOT NULL,
    UNIQUE(competitorId, url)
  );

  CREATE TABLE IF NOT EXISTS Cell (
    competitorId TEXT NOT NULL,
    dimension TEXT NOT NULL,
    value TEXT NOT NULL,
    sourceUrl TEXT NOT NULL,
    evidence TEXT NOT NULL,
    status TEXT NOT NULL,
    fetchedAt TEXT NOT NULL,
    PRIMARY KEY (competitorId, dimension)
  );

  CREATE TABLE IF NOT EXISTS Insights (
    projectId TEXT PRIMARY KEY,
    findings TEXT NOT NULL,
    gaps TEXT NOT NULL,
    opportunities TEXT NOT NULL
  );
`);

type ProjectSummaryRow = {
  id: string;
  name: string;
  createdAt: string;
  hasBrief: number;
  intakeStatus: ProjectListItem["intakeStatus"];
};

type BriefRow = {
  product: string;
  problem: string;
  segment: string;
  market: string;
  researchQuestion: string;
  ownValueProp: string | null;
  ownPricing: string | null;
  dimensions: string;
  qa: string;
};

export function listProjects(): ProjectListItem[] {
  const rows = database
    .prepare(
      `SELECT
        Project.id,
        Project.name,
        Project.createdAt,
        CASE WHEN Brief.projectId IS NULL THEN 0 ELSE 1 END AS hasBrief,
        COALESCE(IntakeSession.status, 'not_started') AS intakeStatus
      FROM Project
      LEFT JOIN Brief ON Brief.projectId = Project.id
      LEFT JOIN IntakeSession ON IntakeSession.projectId = Project.id
      ORDER BY Project.createdAt DESC`,
    )
    .all() as ProjectSummaryRow[];

  return rows.map((row) =>
    ProjectListItemSchema.parse({
      ...row,
      hasBrief: Boolean(row.hasBrief),
    }),
  );
}

export function getProject(projectId: string): Project | null {
  const row = database
    .prepare("SELECT id, name, createdAt FROM Project WHERE id = ?")
    .get(projectId) as Project | undefined;

  return row ? ProjectSchema.parse(row) : null;
}

export function createProject(project: Project): void {
  database
    .prepare("INSERT INTO Project (id, name, createdAt) VALUES (?, ?, ?)")
    .run(project.id, project.name, project.createdAt);
}

export function getIntakeSession(projectId: string): IntakeSession | null {
  const row = database
    .prepare("SELECT payload FROM IntakeSession WHERE projectId = ?")
    .get(projectId) as { payload: string } | undefined;

  if (!row) {
    return null;
  }

  return IntakeSessionSchema.parse(JSON.parse(row.payload));
}

export function saveIntakeSession(session: IntakeSession): void {
  database
    .prepare(
      `INSERT INTO IntakeSession (projectId, status, payload, updatedAt)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(projectId) DO UPDATE SET
        status = excluded.status,
        payload = excluded.payload,
        updatedAt = excluded.updatedAt`,
    )
    .run(
      session.projectId,
      session.status,
      JSON.stringify(session),
      session.updatedAt,
    );
}

export function getBrief(projectId: string): Brief | null {
  const row = database
    .prepare(
      `SELECT product, problem, segment, market, researchQuestion, ownValueProp,
        ownPricing, dimensions, qa
      FROM Brief WHERE projectId = ?`,
    )
    .get(projectId) as BriefRow | undefined;

  if (!row) {
    return null;
  }

  return BriefSchema.parse({
    ...row,
    ownValueProp: row.ownValueProp ?? "",
    ownPricing: row.ownPricing ?? "",
    dimensions: JSON.parse(row.dimensions),
    qa: JSON.parse(row.qa),
  });
}

export function approveBrief(
  projectId: string,
  brief: Brief,
  session: IntakeSession,
): void {
  const save = database.transaction(() => {
    database
      .prepare(
        `INSERT INTO Brief (
          projectId, product, problem, segment, market, researchQuestion,
          ownValueProp, ownPricing, dimensions, qa
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(projectId) DO UPDATE SET
          product = excluded.product,
          problem = excluded.problem,
          segment = excluded.segment,
          market = excluded.market,
          researchQuestion = excluded.researchQuestion,
          ownValueProp = excluded.ownValueProp,
          ownPricing = excluded.ownPricing,
          dimensions = excluded.dimensions,
          qa = excluded.qa`,
      )
      .run(
        projectId,
        brief.product,
        brief.problem,
        brief.segment,
        brief.market,
        brief.researchQuestion,
        brief.ownValueProp,
        brief.ownPricing,
        JSON.stringify(brief.dimensions),
        JSON.stringify(brief.qa),
      );

    saveIntakeSession({
      ...session,
      pendingBrief: brief,
      pendingQuestions: [],
      status: "approved",
      updatedAt: new Date().toISOString(),
    });
  });

  save();
}

export default database;
