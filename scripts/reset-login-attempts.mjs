import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const databasePath = path.join(process.cwd(), "data", "radar.db");

if (!fs.existsSync(databasePath)) {
  console.log("No hay intentos fallidos que limpiar.");
} else {
  const database = new Database(databasePath);
  try {
    const table = database
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'AuthLoginAttempt'",
      )
      .get();
    if (!table) {
      console.log("No hay intentos fallidos que limpiar.");
    } else {
      const { changes } = database
        .prepare("DELETE FROM AuthLoginAttempt")
        .run();
      console.log(`Se limpiaron ${changes} intentos fallidos.`);
    }
  } finally {
    database.close();
  }
}
