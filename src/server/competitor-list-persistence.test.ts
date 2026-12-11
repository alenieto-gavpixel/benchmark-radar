import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const database = new Database(":memory:");
let db: typeof import("./db");

beforeAll(async () => {
  database.exec(`
    CREATE TABLE Project (id TEXT PRIMARY KEY, name TEXT NOT NULL, createdAt TEXT NOT NULL);
    CREATE TABLE Competitor (id TEXT PRIMARY KEY, projectId TEXT NOT NULL, name TEXT NOT NULL, website TEXT NOT NULL);
    INSERT INTO Project VALUES ('legacy', 'Legacy', '2026-01-01');
    INSERT INTO Competitor VALUES ('legacy-competitor', 'legacy', 'Existing', 'https://existing.example');
  `);
  vi.doMock("better-sqlite3", () => ({
    default: function () {
      return database;
    },
  }));
  vi.doMock("@/server/data-directory", () => ({ prepareDataDirectory: () => "." }));
  db = await import("./db");
});

afterAll(() => {
  database.close();
  vi.doUnmock("better-sqlite3");
  vi.doUnmock("@/server/data-directory");
});

describe("saved competitor list", () => {
  it("recognizes existing competitors during migration", () => {
    expect(db.hasSavedCompetitorList("legacy")).toBe(true);
  });

  it("remembers a saved list even after its competitors are removed", () => {
    const projectId = "72a8ea34-3f53-4d60-9549-3d4aa4f1773c";
    db.createProject({
      id: projectId,
      name: "Test",
      createdAt: "2026-01-01T00:00:00.000Z",
      createdByRole: "dueña",
    });
    expect(db.hasSavedCompetitorList(projectId)).toBe(false);
    db.saveCompetitors(projectId, [{
      id: "72a8ea34-3f53-4d60-9549-3d4aa4f1773d",
      name: "Competitor",
      website: "https://example.com/",
    }], true);
    expect(() => db.saveCompetitors(projectId, [], true)).toThrow(
      "La lista de competidores ya fue guardada.",
    );
    expect(db.getCompetitors(projectId)).toHaveLength(1);
    db.saveCompetitors(projectId, []);
    expect(db.getCompetitors(projectId)).toEqual([]);
    expect(db.hasSavedCompetitorList(projectId)).toBe(true);
    expect(() => db.saveCompetitors(projectId, [], true)).toThrow(
      "La lista de competidores ya fue guardada.",
    );
  });

  it("persists page review drafts and removes them when the competitor changes site", () => {
    const projectId = "72a8ea34-3f53-4d60-9549-3d4aa4f1773e";
    const competitorId = "72a8ea34-3f53-4d60-9549-3d4aa4f1773f";
    db.createProject({ id: projectId, name: "Test", createdAt: "2026-01-01T00:00:00.000Z", createdByRole: "dueña" });
    db.saveCompetitors(projectId, [{ id: competitorId, name: "Competitor", website: "https://example.com/" }]);
    const draft = {
      competitorId, mapUrlCount: 9, acceptedUrlCount: 5, error: null,
      pages: [
        { url: "https://example.com/pricing", dimensions: ["Precio"], selected: false, source: "Claude" as const },
        { url: "https://example.com/help", dimensions: ["Soporte"], selected: true, source: "Manual" as const },
      ],
    };
    db.savePageReviews([draft]);
    expect(db.getPageReviews(projectId)).toEqual([draft]);
    db.saveCompetitors(projectId, [{ id: competitorId, name: "Competitor", website: "https://other.example/" }]);
    expect(db.getPageReviews(projectId)).toEqual([]);
    db.savePageReviews([{ ...draft, pages: [] }]);
    db.deleteProject(projectId);
    expect(database.prepare("SELECT COUNT(*) AS count FROM PageReview WHERE competitorId = ?").get(competitorId))
      .toEqual({ count: 0 });
  });
});
