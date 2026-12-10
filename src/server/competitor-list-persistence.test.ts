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
});
