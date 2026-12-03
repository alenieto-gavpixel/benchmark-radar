import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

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

export default database;
