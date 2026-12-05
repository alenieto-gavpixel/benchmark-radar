import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BriefSchema,
  CompetitorSchema,
  IntakeSessionSchema,
  ProjectListItemSchema,
  ProjectSchema,
  type Brief,
  type Competitor,
  type CompetitorInput,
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
    website TEXT NOT NULL,
    canonicalWebsite TEXT
  );

  CREATE TABLE IF NOT EXISTS Page (
    id TEXT PRIMARY KEY,
    competitorId TEXT NOT NULL,
    url TEXT NOT NULL,
    markdown TEXT NOT NULL,
    fetchedAt TEXT NOT NULL,
    dimensions TEXT NOT NULL DEFAULT '[]',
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

const competitorColumns = database.pragma("table_info(Competitor)") as Array<{ name: string }>;
if (!competitorColumns.some((column) => column.name === "canonicalWebsite")) {
  database.exec("ALTER TABLE Competitor ADD COLUMN canonicalWebsite TEXT");
}

const pageColumns = database.pragma("table_info(Page)") as Array<{ name: string }>;
if (!pageColumns.some((column) => column.name === "dimensions")) {
  database.exec("ALTER TABLE Page ADD COLUMN dimensions TEXT NOT NULL DEFAULT '[]'");
}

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

type CompetitorRow = {
  id: string;
  name: string;
  website: string;
  canonicalWebsite: string | null;
};

type CachedPageRow = {
  competitorId: string;
  url: string;
  markdown: string;
  fetchedAt: string;
  dimensions: string[];
};

type CachedPageDatabaseRow = Omit<CachedPageRow, "dimensions"> & {
  dimensions: string;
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

export function getCompetitors(projectId: string): Competitor[] {
  const rows = database
    .prepare(
      "SELECT id, name, website, canonicalWebsite FROM Competitor WHERE projectId = ? ORDER BY rowid",
    )
    .all(projectId) as CompetitorRow[];

  return rows.map((row) => CompetitorSchema.parse(row));
}

export function saveCompetitors(
  projectId: string,
  competitors: Array<CompetitorInput & { id: string }>,
): void {
  const save = database.transaction(() => {
    const existing = database
      .prepare("SELECT id, website FROM Competitor WHERE projectId = ?")
      .all(projectId) as Array<{ id: string; website: string }>;
    const existingById = new Map(existing.map((competitor) => [competitor.id, competitor]));
    const submittedIds = new Set(competitors.map((competitor) => competitor.id));

    for (const competitor of competitors) {
      if (!existingById.has(competitor.id)) {
        const owner = database
          .prepare("SELECT projectId FROM Competitor WHERE id = ?")
          .get(competitor.id) as { projectId: string } | undefined;
        if (owner) {
          throw new Error("La lista incluye un competidor que no pertenece a este proyecto.");
        }
      }
    }

    for (const oldCompetitor of existing) {
      if (!submittedIds.has(oldCompetitor.id)) {
        database.prepare("DELETE FROM Page WHERE competitorId = ?").run(oldCompetitor.id);
        database.prepare("DELETE FROM Competitor WHERE id = ?").run(oldCompetitor.id);
      }
    }

    for (const competitor of competitors) {
      const oldCompetitor = existingById.get(competitor.id);
      if (
        oldCompetitor &&
        new URL(oldCompetitor.website).hostname.replace(/^www\./i, "").toLowerCase() !==
          new URL(competitor.website).hostname.replace(/^www\./i, "").toLowerCase()
      ) {
        database.prepare("DELETE FROM Page WHERE competitorId = ?").run(competitor.id);
        database
          .prepare("UPDATE Competitor SET canonicalWebsite = NULL WHERE id = ?")
          .run(competitor.id);
      }

      database
        .prepare(
          `INSERT INTO Competitor (id, projectId, name, website, canonicalWebsite)
          VALUES (?, ?, ?, ?, NULL)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            website = excluded.website`,
        )
        .run(competitor.id, projectId, competitor.name, competitor.website);
    }
  });

  save();
}

export function setCompetitorCanonicalWebsite(
  competitorId: string,
  canonicalWebsite: string,
): void {
  database
    .prepare("UPDATE Competitor SET canonicalWebsite = ? WHERE id = ?")
    .run(canonicalWebsite, competitorId);
}

export function getCachedPages(projectId: string): Array<{
  competitorId: string;
  url: string;
  dimensions: string[];
  fetchedAt: string;
  characterCount: number;
}> {
  const rows = database
    .prepare(
      `SELECT Page.competitorId, Page.url, Page.dimensions, Page.fetchedAt,
        length(Page.markdown) AS characterCount
      FROM Page
      INNER JOIN Competitor ON Competitor.id = Page.competitorId
      WHERE Competitor.projectId = ?
      ORDER BY Page.fetchedAt DESC`,
    )
    .all(projectId) as Array<{
    competitorId: string;
    url: string;
    dimensions: string;
    fetchedAt: string;
    characterCount: number;
  }>;

  return rows.map((row) => ({
    ...row,
    dimensions: JSON.parse(row.dimensions) as string[],
  }));
}

export function getCachedPage(
  competitorId: string,
  url: string,
): CachedPageRow | null {
  const row = database
    .prepare(
      "SELECT competitorId, url, markdown, fetchedAt, dimensions FROM Page WHERE competitorId = ? AND url = ?",
    )
    .get(competitorId, url) as CachedPageDatabaseRow | undefined;

  return row
    ? { ...row, dimensions: JSON.parse(row.dimensions) as string[] }
    : null;
}

export function saveCachedPage(
  page: CachedPageRow,
): void {
  database
    .prepare(
      `INSERT INTO Page (id, competitorId, url, markdown, fetchedAt, dimensions)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(competitorId, url) DO UPDATE SET
        markdown = excluded.markdown,
        fetchedAt = excluded.fetchedAt,
        dimensions = excluded.dimensions`,
    )
    .run(
      randomUUID(),
      page.competitorId,
      page.url,
      page.markdown,
      page.fetchedAt,
      JSON.stringify(page.dimensions),
    );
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
