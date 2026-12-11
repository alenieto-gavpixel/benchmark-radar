import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import type { LoginAttemptStore } from "@/lib/auth";
import { prepareDataDirectory } from "@/server/data-directory";
import {
  BriefSchema,
  CellStatusSchema,
  ClaudeInsightsSchema,
  CompetitorSchema,
  InsightsValidationSummarySchema,
  IntakeSessionSchema,
  PageReviewSchema,
  ProjectListItemSchema,
  ProjectSchema,
  normalizeDimensionKey,
  type Brief,
  type Competitor,
  type CompetitorInput,
  type IntakeSession,
  type Project,
  type ProjectListItem,
} from "@/lib/schemas";
import { normalizeResearchLanguage } from "@/lib/language";

type ClaudeInsights = z.infer<typeof ClaudeInsightsSchema>;

const dataDirectory = prepareDataDirectory();
const databasePath = path.join(dataDirectory, "radar.db");

const database = new Database(databasePath);

database.pragma("journal_mode = WAL");
database.function("normalize_dimension", { deterministic: true }, normalizeDimensionKey);
database.exec(`
  CREATE TABLE IF NOT EXISTS Project (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    createdByRole TEXT NOT NULL DEFAULT 'dueña',
    competitorListSaved INTEGER NOT NULL DEFAULT 0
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

  CREATE TABLE IF NOT EXISTS PageReview (
    competitorId TEXT PRIMARY KEY,
    pages TEXT NOT NULL,
    mapUrlCount INTEGER,
    acceptedUrlCount INTEGER,
    error TEXT
  );

  CREATE TABLE IF NOT EXISTS Cell (
    competitorId TEXT NOT NULL,
    dimension TEXT NOT NULL,
    value TEXT NOT NULL,
    sourceUrl TEXT,
    evidence TEXT,
    status TEXT NOT NULL,
    fetchedAt TEXT NOT NULL,
    validationReason TEXT,
    PRIMARY KEY (competitorId, dimension)
  );

  CREATE TABLE IF NOT EXISTS Insights (
    projectId TEXT PRIMARY KEY,
    findings TEXT NOT NULL,
    gaps TEXT NOT NULL,
    opportunities TEXT NOT NULL,
    answerability TEXT NOT NULL DEFAULT '{}',
    validation TEXT NOT NULL DEFAULT '{}',
    inputHash TEXT NOT NULL DEFAULT '',
    generatedAt TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS AuthLoginAttempt (
    addressHash TEXT NOT NULL,
    attemptedAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS AuthLoginAttempt_address_time_idx
    ON AuthLoginAttempt(addressHash, attemptedAt);
  CREATE TABLE IF NOT EXISTS GuestDailyUsage (
    day TEXT NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('ai', 'pages')),
    count INTEGER NOT NULL CHECK(count >= 0),
    PRIMARY KEY (day, category)
  );
`);

const projectColumns = database.pragma("table_info(Project)") as Array<{ name: string }>;
if (!projectColumns.some((column) => column.name === "createdByRole")) {
  database.exec("ALTER TABLE Project ADD COLUMN createdByRole TEXT NOT NULL DEFAULT 'dueña'");
}
if (!projectColumns.some((column) => column.name === "competitorListSaved")) {
  database.transaction(() => {
    database.exec("ALTER TABLE Project ADD COLUMN competitorListSaved INTEGER NOT NULL DEFAULT 0");
    database.exec(
      "UPDATE Project SET competitorListSaved = 1 WHERE EXISTS (SELECT 1 FROM Competitor WHERE Competitor.projectId = Project.id)",
    );
  })();
}

const competitorColumns = database.pragma("table_info(Competitor)") as Array<{ name: string }>;
if (!competitorColumns.some((column) => column.name === "canonicalWebsite")) {
  database.exec("ALTER TABLE Competitor ADD COLUMN canonicalWebsite TEXT");
}

const pageColumns = database.pragma("table_info(Page)") as Array<{ name: string }>;
if (!pageColumns.some((column) => column.name === "dimensions")) {
  database.exec("ALTER TABLE Page ADD COLUMN dimensions TEXT NOT NULL DEFAULT '[]'");
}

const insightsColumns = database.pragma("table_info(Insights)") as Array<{
  name: string;
}>;
if (!insightsColumns.some((column) => column.name === "answerability")) {
  database.exec("ALTER TABLE Insights ADD COLUMN answerability TEXT NOT NULL DEFAULT '{}'");
}
if (!insightsColumns.some((column) => column.name === "inputHash")) {
  database.exec("ALTER TABLE Insights ADD COLUMN inputHash TEXT NOT NULL DEFAULT ''");
}
if (!insightsColumns.some((column) => column.name === "generatedAt")) {
  database.exec("ALTER TABLE Insights ADD COLUMN generatedAt TEXT NOT NULL DEFAULT ''");
}
if (!insightsColumns.some((column) => column.name === "validation")) {
  database.exec("ALTER TABLE Insights ADD COLUMN validation TEXT NOT NULL DEFAULT '{}'");
}

const cellColumns = database.pragma("table_info(Cell)") as Array<{
  name: string;
  notnull: number;
}>;
const sourceUrlColumn = cellColumns.find((column) => column.name === "sourceUrl");
const evidenceColumn = cellColumns.find((column) => column.name === "evidence");
const hasValidationReason = cellColumns.some(
  (column) => column.name === "validationReason",
);
if (sourceUrlColumn?.notnull || evidenceColumn?.notnull) {
  const validationReasonExpression = hasValidationReason
    ? "validationReason"
    : "NULL";
  const migrateCells = database.transaction(() => {
    database.exec(`
      CREATE TABLE Cell_migration (
        competitorId TEXT NOT NULL,
        dimension TEXT NOT NULL,
        value TEXT NOT NULL,
        sourceUrl TEXT,
        evidence TEXT,
        status TEXT NOT NULL,
        fetchedAt TEXT NOT NULL,
        validationReason TEXT,
        PRIMARY KEY (competitorId, dimension)
      );
      INSERT INTO Cell_migration (
        competitorId, dimension, value, sourceUrl, evidence, status, fetchedAt,
        validationReason
      )
      SELECT competitorId, dimension, value, sourceUrl, evidence, status, fetchedAt,
        ${validationReasonExpression}
      FROM Cell;
      DROP TABLE Cell;
      ALTER TABLE Cell_migration RENAME TO Cell;
    `);
  });
  migrateCells();
} else if (!hasValidationReason) {
  database.exec("ALTER TABLE Cell ADD COLUMN validationReason TEXT");
}

const legacyIntakePayloadSchema = z.object({
  answers: z.object({ language: z.unknown().optional() }).passthrough(),
  pendingBrief: z
    .object({
      qa: z.array(z.object({ question: z.string(), answer: z.string() }).passthrough()),
    })
    .passthrough()
    .nullable()
    .optional(),
}).passthrough();
const legacyBriefQaSchema = z.array(
  z.object({ question: z.string(), answer: z.string() }).passthrough(),
);

const migrateResearchLanguages = database.transaction(() => {
  const intakeRows = database
    .prepare("SELECT projectId, payload FROM IntakeSession")
    .all() as Array<{ projectId: string; payload: string }>;
  const updateIntake = database.prepare(
    "UPDATE IntakeSession SET payload = ? WHERE projectId = ?",
  );
  for (const row of intakeRows) {
    const parsed = legacyIntakePayloadSchema.parse(JSON.parse(row.payload));
    const payload = {
      ...parsed,
      answers: {
        ...parsed.answers,
        language: normalizeResearchLanguage(parsed.answers.language),
      },
      ...(parsed.pendingBrief
        ? {
            pendingBrief: {
              ...parsed.pendingBrief,
              qa: parsed.pendingBrief.qa.map((answer) =>
                answer.question.trim().toLowerCase() === "idioma"
                  ? { ...answer, answer: normalizeResearchLanguage(answer.answer) }
                  : answer,
              ),
            },
          }
        : {}),
    };
    const serialized = JSON.stringify(payload);
    if (serialized !== row.payload) {
      updateIntake.run(serialized, row.projectId);
    }
  }

  const briefRows = database
    .prepare(
      `SELECT projectId, product, problem, ownValueProp, ownPricing,
        researchQuestion, segment, market, dimensions, qa
      FROM Brief`,
    )
    .all() as Array<{
    projectId: string;
    product: string;
    problem: string;
    ownValueProp: string | null;
    ownPricing: string | null;
    researchQuestion: string;
    segment: string;
    market: string;
    dimensions: string;
    qa: string;
  }>;
  const updateBrief = database.prepare("UPDATE Brief SET qa = ? WHERE projectId = ?");
  const updateInsightHash = database.prepare(
    "UPDATE Insights SET inputHash = ? WHERE projectId = ?",
  );
  for (const row of briefRows) {
    const originalQa = legacyBriefQaSchema.parse(JSON.parse(row.qa));
    const originalLanguage =
      originalQa.find(
        (answer) => answer.question.trim().toLowerCase() === "idioma",
      )
        ?.answer ?? "español";
    const normalizedLanguage = normalizeResearchLanguage(originalLanguage);
    const qa = originalQa.map((answer) =>
      answer.question.trim().toLowerCase() === "idioma"
        ? { ...answer, answer: normalizedLanguage }
        : answer,
    );
    const serialized = JSON.stringify(qa);
    if (serialized !== row.qa) {
      updateBrief.run(serialized, row.projectId);
    }

    const dimensions = JSON.parse(row.dimensions) as string[];
    const dimensionKeys = new Set(dimensions.map(normalizeDimensionKey));
    const competitors = database
      .prepare("SELECT id, name FROM Competitor WHERE projectId = ? ORDER BY rowid")
      .all(row.projectId) as Array<{ id: string; name: string }>;
    const cells = (
      database
        .prepare(
          `SELECT Cell.competitorId, Cell.dimension, Cell.value, Cell.sourceUrl,
            Cell.evidence, Cell.status, Cell.fetchedAt, Cell.validationReason
          FROM Cell
          INNER JOIN Competitor ON Competitor.id = Cell.competitorId
          WHERE Competitor.projectId = ?
          ORDER BY Competitor.rowid, Cell.rowid`,
        )
        .all(row.projectId) as Array<{
        competitorId: string;
        dimension: string;
        value: string;
        sourceUrl: string | null;
        evidence: string | null;
        status: string;
        fetchedAt: string;
        validationReason: string | null;
      }>
    ).filter((cell) => dimensionKeys.has(normalizeDimensionKey(cell.dimension)));
    const buildHash = (language: string) =>
      createHash("sha256")
        .update(
          JSON.stringify({
            brief: {
              product: row.product,
              problem: row.problem,
              ownValueProp: row.ownValueProp ?? "",
              ownPricing: row.ownPricing ?? "",
              researchQuestion: row.researchQuestion,
              segment: row.segment,
              market: row.market,
              dimensions,
              language,
            },
            competitors,
            cells,
          }),
        )
        .digest("hex");
    const savedInsight = database
      .prepare("SELECT inputHash FROM Insights WHERE projectId = ?")
      .get(row.projectId) as { inputHash: string } | undefined;
    const legacyHash = buildHash(originalLanguage);
    if (savedInsight?.inputHash === legacyHash) {
      updateInsightHash.run(buildHash(normalizedLanguage), row.projectId);
    }
  }
});
migrateResearchLanguages();

type ProjectSummaryRow = {
  id: string;
  name: string;
  createdAt: string;
  createdByRole: ProjectListItem["createdByRole"];
  hasBrief: number;
  intakeStatus: ProjectListItem["intakeStatus"];
  stage: ProjectListItem["stage"];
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

export type CellRecord = {
  competitorId: string;
  dimension: string;
  value: string;
  sourceUrl: string | null;
  evidence: string | null;
  status: z.infer<typeof CellStatusSchema>;
  fetchedAt: string;
  validationReason: string | null;
};

type CellDatabaseRow = Omit<CellRecord, "status"> & { status: string };

export type SavedInsights = ClaudeInsights & {
  validation: z.infer<typeof InsightsValidationSummarySchema>;
  inputHash: string;
  generatedAt: string;
};

type InsightsDatabaseRow = {
  findings: string;
  gaps: string;
  opportunities: string;
  answerability: string;
  validation: string;
  inputHash: string;
  generatedAt: string;
};

export function listProjects(): ProjectListItem[] {
  const rows = database
    .prepare(
      `WITH project_summary AS (
      SELECT
        Project.id,
        Project.name,
        Project.createdAt,
        Project.createdByRole,
        CASE WHEN Brief.projectId IS NULL THEN 0 ELSE 1 END AS hasBrief,
        COALESCE(IntakeSession.status, 'not_started') AS intakeStatus,
        Brief.dimensions,
        (SELECT COUNT(*) FROM Competitor WHERE Competitor.projectId = Project.id) AS competitorCount,
        EXISTS (
          SELECT 1 FROM Competitor c
          WHERE c.projectId = Project.id
          AND NOT EXISTS (SELECT 1 FROM Page p WHERE p.competitorId = c.id)
        ) AS missingPages
      FROM Project
      LEFT JOIN Brief ON Brief.projectId = Project.id
      LEFT JOIN IntakeSession ON IntakeSession.projectId = Project.id
      )
      SELECT id, name, createdAt, createdByRole, hasBrief, intakeStatus,
        CASE
          WHEN intakeStatus = 'review' OR (intakeStatus = 'approved' AND hasBrief = 0) THEN 'plan'
          WHEN intakeStatus != 'approved' THEN 'entrevista'
          WHEN competitorCount < 3 OR competitorCount > 4 THEN 'competidores'
          WHEN NOT EXISTS (
            SELECT 1 FROM Competitor c, json_each(project_summary.dimensions) d
            WHERE c.projectId = project_summary.id
            AND NOT EXISTS (
              SELECT 1 FROM Cell cell
              WHERE cell.competitorId = c.id
              AND normalize_dimension(cell.dimension) = normalize_dimension(d.value)
            )
          ) THEN 'insights'
          WHEN missingPages THEN 'paginas'
          ELSE 'matriz'
        END AS stage
      FROM project_summary
      ORDER BY createdAt DESC`,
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
    .prepare("SELECT id, name, createdAt, createdByRole FROM Project WHERE id = ?")
    .get(projectId) as Project | undefined;

  return row ? ProjectSchema.parse(row) : null;
}

export function createProject(project: Project): void {
  database
    .prepare("INSERT INTO Project (id, name, createdAt, createdByRole) VALUES (?, ?, ?, ?)")
    .run(project.id, project.name, project.createdAt, project.createdByRole);
}

export type GuestUsageCategory = "ai" | "pages";

export function getGuestDailyUsage(day: string): { ai: number; pages: number } {
  const rows = database.prepare(
    "SELECT category, count FROM GuestDailyUsage WHERE day = ?",
  ).all(day) as Array<{ category: GuestUsageCategory; count: number }>;
  return rows.reduce(
    (usage, row) => ({ ...usage, [row.category]: row.count }),
    { ai: 0, pages: 0 },
  );
}

export function reserveGuestDailyUsage(
  day: string, category: GuestUsageCategory, amount: number, limit: number,
): boolean {
  if (!Number.isSafeInteger(amount) || amount < 1 ||
      !Number.isSafeInteger(limit) || limit < 0) {
    throw new Error("Cantidad o límite diario inválido.");
  }
  const reserve = database.transaction(() => {
    const row = database.prepare(
      "SELECT count FROM GuestDailyUsage WHERE day = ? AND category = ?",
    ).get(day, category) as { count: number } | undefined;
    if ((row?.count ?? 0) + amount > limit) return false;
    database.prepare(
      `INSERT INTO GuestDailyUsage (day, category, count) VALUES (?, ?, ?)
       ON CONFLICT(day, category) DO UPDATE SET count = count + excluded.count`,
    ).run(day, category, amount);
    return true;
  });
  return reserve.immediate();
}

export function renameProject(projectId: string, name: string): void {
  database.prepare("UPDATE Project SET name = ? WHERE id = ?").run(name, projectId);
}

export function deleteProject(projectId: string): boolean {
  const remove = database.transaction(() => {
    const project = database
      .prepare("SELECT id FROM Project WHERE id = ?")
      .get(projectId);
    if (!project) {
      return false;
    }

    database.prepare("DELETE FROM Insights WHERE projectId = ?").run(projectId);
    database
      .prepare(
        `DELETE FROM Cell WHERE competitorId IN (
          SELECT id FROM Competitor WHERE projectId = ?
        )`,
      )
      .run(projectId);
    database
      .prepare(
        `DELETE FROM Page WHERE competitorId IN (
          SELECT id FROM Competitor WHERE projectId = ?
        )`,
      )
      .run(projectId);
    database.prepare(
      "DELETE FROM PageReview WHERE competitorId IN (SELECT id FROM Competitor WHERE projectId = ?)",
    ).run(projectId);
    database.prepare("DELETE FROM Competitor WHERE projectId = ?").run(projectId);
    database.prepare("DELETE FROM Brief WHERE projectId = ?").run(projectId);
    database.prepare("DELETE FROM IntakeSession WHERE projectId = ?").run(projectId);
    database.prepare("DELETE FROM Project WHERE id = ?").run(projectId);
    return true;
  });

  return remove();
}

export function getCompetitors(projectId: string): Competitor[] {
  const rows = database
    .prepare(
      "SELECT id, name, website, canonicalWebsite FROM Competitor WHERE projectId = ? ORDER BY rowid",
    )
    .all(projectId) as CompetitorRow[];

  return rows.map((row) => CompetitorSchema.parse(row));
}

export function hasSavedCompetitorList(projectId: string): boolean {
  const row = database.prepare(
    "SELECT competitorListSaved FROM Project WHERE id = ?",
  ).get(projectId) as { competitorListSaved: number } | undefined;
  return row?.competitorListSaved === 1;
}

export function saveCompetitors(
  projectId: string,
  competitors: Array<CompetitorInput & { id: string }>,
  onlyIfUninitialized = false,
): void {
  const save = database.transaction(() => {
    const existing = database
      .prepare("SELECT id, website FROM Competitor WHERE projectId = ?")
      .all(projectId) as Array<{ id: string; website: string }>;
    if (onlyIfUninitialized && (existing.length > 0 || hasSavedCompetitorList(projectId))) {
      throw new Error("La lista de competidores ya fue guardada. Recarga el proyecto para revisarla.");
    }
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
        database.prepare("DELETE FROM PageReview WHERE competitorId = ?").run(oldCompetitor.id);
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
        database.prepare("DELETE FROM PageReview WHERE competitorId = ?").run(competitor.id);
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
    database.prepare("UPDATE Project SET competitorListSaved = 1 WHERE id = ?").run(projectId);
  });

  save.immediate();
}

export function setCompetitorCanonicalWebsite(
  competitorId: string,
  canonicalWebsite: string,
): void {
  database
    .prepare("UPDATE Competitor SET canonicalWebsite = ? WHERE id = ?")
    .run(canonicalWebsite, competitorId);
}

export function getPageReviews(projectId: string): Array<z.infer<typeof PageReviewSchema>> {
  const rows = database.prepare(
    `SELECT PageReview.competitorId, PageReview.pages, PageReview.mapUrlCount,
      PageReview.acceptedUrlCount, PageReview.error
    FROM PageReview INNER JOIN Competitor ON Competitor.id = PageReview.competitorId
    WHERE Competitor.projectId = ?`,
  ).all(projectId) as Array<{
    competitorId: string;
    pages: string;
    mapUrlCount: number | null;
    acceptedUrlCount: number | null;
    error: string | null;
  }>;
  return rows.map((row) => PageReviewSchema.parse({ ...row, pages: JSON.parse(row.pages) }));
}

export function savePageReviews(reviews: Array<z.infer<typeof PageReviewSchema>>): void {
  const save = database.transaction(() => {
    const statement = database.prepare(
      `INSERT INTO PageReview (competitorId, pages, mapUrlCount, acceptedUrlCount, error)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(competitorId) DO UPDATE SET pages = excluded.pages,
         mapUrlCount = excluded.mapUrlCount, acceptedUrlCount = excluded.acceptedUrlCount,
         error = excluded.error`,
    );
    for (const review of reviews) {
      const parsed = PageReviewSchema.parse(review);
      statement.run(parsed.competitorId, JSON.stringify(parsed.pages), parsed.mapUrlCount, parsed.acceptedUrlCount, parsed.error);
    }
  });
  save();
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

export function getCachedPagesWithMarkdown(
  competitorId: string,
): CachedPageRow[] {
  const rows = database
    .prepare(
      "SELECT competitorId, url, markdown, fetchedAt, dimensions FROM Page WHERE competitorId = ? ORDER BY fetchedAt DESC",
    )
    .all(competitorId) as CachedPageDatabaseRow[];

  return rows.map((row) => ({
    ...row,
    dimensions: JSON.parse(row.dimensions) as string[],
  }));
}

export function getCells(projectId: string): CellRecord[] {
  const rows = database
    .prepare(
      `SELECT Cell.competitorId, Cell.dimension, Cell.value, Cell.sourceUrl,
        Cell.evidence, Cell.status, Cell.fetchedAt, Cell.validationReason
      FROM Cell
      INNER JOIN Competitor ON Competitor.id = Cell.competitorId
      WHERE Competitor.projectId = ?
      ORDER BY Competitor.rowid, Cell.rowid`,
    )
    .all(projectId) as CellDatabaseRow[];

  return rows.map((row) => ({
    ...row,
    status: CellStatusSchema.parse(row.status),
  }));
}

export function saveCells(cells: CellRecord[]): void {
  const competitorIds = [...new Set(cells.map((cell) => cell.competitorId))];
  const save = database.transaction(() => {
    const remove = database.prepare("DELETE FROM Cell WHERE competitorId = ?");
    for (const competitorId of competitorIds) {
      remove.run(competitorId);
    }

    const insert = database.prepare(
      `INSERT INTO Cell (
        competitorId, dimension, value, sourceUrl, evidence, status, fetchedAt,
        validationReason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const cell of cells) {
      insert.run(
        cell.competitorId,
        cell.dimension,
        cell.value,
        cell.sourceUrl,
        cell.evidence,
        cell.status,
        cell.fetchedAt,
        cell.validationReason,
      );
    }
  });

  save();
}

export function getInsights(projectId: string): SavedInsights | null {
  const row = database
    .prepare(
      `SELECT findings, gaps, opportunities, answerability, validation, inputHash, generatedAt
      FROM Insights WHERE projectId = ?`,
    )
    .get(projectId) as InsightsDatabaseRow | undefined;

  if (!row || !row.inputHash || !row.generatedAt || row.answerability === "{}") {
    return null;
  }

  const insights = ClaudeInsightsSchema.parse({
    findings: JSON.parse(row.findings),
    gaps: JSON.parse(row.gaps),
    opportunities: JSON.parse(row.opportunities),
    answerability: JSON.parse(row.answerability),
  });
  const validation =
    row.validation === "{}"
      ? InsightsValidationSummarySchema.parse({
          accepted: 0,
          rejected: 0,
          issues: [],
        })
      : InsightsValidationSummarySchema.parse(JSON.parse(row.validation));

  return {
    ...insights,
    validation,
    inputHash: row.inputHash,
    generatedAt: row.generatedAt,
  };
}

export function saveInsights(
  projectId: string,
  insights: ClaudeInsights,
  validation: z.infer<typeof InsightsValidationSummarySchema>,
  inputHash: string,
  generatedAt: string,
): void {
  database
    .prepare(
      `INSERT INTO Insights (
        projectId, findings, gaps, opportunities, answerability, validation, inputHash, generatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(projectId) DO UPDATE SET
        findings = excluded.findings,
        gaps = excluded.gaps,
        opportunities = excluded.opportunities,
        answerability = excluded.answerability,
        validation = excluded.validation,
        inputHash = excluded.inputHash,
        generatedAt = excluded.generatedAt`,
    )
    .run(
      projectId,
      JSON.stringify(insights.findings),
      JSON.stringify(insights.gaps),
      JSON.stringify(insights.opportunities),
      JSON.stringify(insights.answerability),
      JSON.stringify(validation),
      inputHash,
      generatedAt,
    );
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

export const loginAttemptStore: LoginAttemptStore = {
    countFailures(addressHash, since) {
      database
        .prepare("DELETE FROM AuthLoginAttempt WHERE attemptedAt <= ?")
        .run(since);
      const row = database
        .prepare(
          "SELECT COUNT(*) AS count FROM AuthLoginAttempt WHERE addressHash = ? AND attemptedAt > ?",
        )
        .get(addressHash, since) as { count: number };
      return row.count;
    },
    recordFailure(addressHash, attemptedAt) {
      database
        .prepare(
          "INSERT INTO AuthLoginAttempt (addressHash, attemptedAt) VALUES (?, ?)",
        )
        .run(addressHash, attemptedAt);
    },
    clearFailures(addressHash) {
      database
        .prepare("DELETE FROM AuthLoginAttempt WHERE addressHash = ?")
        .run(addressHash);
    },
};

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
