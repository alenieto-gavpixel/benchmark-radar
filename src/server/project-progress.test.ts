import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const database = new Database(":memory:");
let db: typeof import("./db");

beforeAll(async () => {
  vi.doMock("better-sqlite3", () => ({
    default: function () { return database; },
  }));
  vi.doMock("@/server/data-directory", () => ({ prepareDataDirectory: () => "." }));
  db = await import("./db");
});

afterAll(() => {
  database.close();
  vi.doUnmock("better-sqlite3");
  vi.doUnmock("@/server/data-directory");
});

describe("project progress listing", () => {
  it("derives all six stages in one query and requires a complete matrix", () => {
    const now = "2026-01-01T00:00:00.000Z";
    const projectIds = Array.from({ length: 6 }, () => randomUUID());
    for (const [index, id] of projectIds.entries()) {
      db.createProject({ id, name: `Project ${index}`, createdAt: now, createdByRole: "dueña" });
      if (index === 0) continue;
      database.prepare("INSERT INTO IntakeSession VALUES (?, ?, ?, ?)").run(id, index === 1 ? "review" : "approved", "{}", now);
      if (index === 1) continue;
      database.prepare(`INSERT INTO Brief
        (projectId, product, problem, segment, market, researchQuestion, dimensions, qa)
        VALUES (?, 'Product', 'Problem', 'Segment', 'Market', 'Question', ?, '[]')`)
        .run(id, JSON.stringify(["Precio", "Funcionalidades"]));
      if (index === 2) continue;
      for (let competitorIndex = 0; competitorIndex < 3; competitorIndex++) {
        const competitorId = randomUUID();
        database.prepare("INSERT INTO Competitor (id, projectId, name, website) VALUES (?, ?, ?, ?)")
          .run(competitorId, id, "Competitor", "https://example.com");
        if (index >= 4) {
          database.prepare("INSERT INTO Page (id, competitorId, url, markdown, fetchedAt) VALUES (?, ?, ?, ?, ?)")
            .run(randomUUID(), competitorId, "https://example.com", "Public page", now);
        }
        if (index >= 4) {
          for (const dimension of index === 4 ? ["precio"] : ["precio", "funcionalidades"]) {
            database.prepare(`INSERT INTO Cell
              (competitorId, dimension, value, status, fetchedAt)
              VALUES (?, ?, 'No encontrado', 'no_encontrado', ?)`)
              .run(competitorId, dimension, now);
          }
        }
      }
    }

    const prepare = vi.spyOn(database, "prepare");
    const projects = db.listProjects();
    expect(prepare).toHaveBeenCalledTimes(1);
    prepare.mockRestore();
    expect(projectIds.map((id) => projects.find((project) => project.id === id)?.stage))
      .toEqual(["entrevista", "plan", "competidores", "paginas", "matriz", "insights"]);
  });
});
