/**
 * Apply Wave E oauth_accounts / oauth_link_pending DDL. Never prints passwords.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sqlPath = path.join(__dirname, "../sql/global_auth_wave_e_factors.sql");

async function main() {
  const pool = await mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    multipleStatements: true,
  });
  const sql = fs.readFileSync(sqlPath, "utf8");
  await pool.query(sql);
  const [t] = await pool.query("SHOW TABLES FROM global_auth LIKE 'oauth_accounts'");
  const [p] = await pool.query("SHOW TABLES FROM global_auth LIKE 'oauth_link_pending'");
  console.log(
    JSON.stringify({
      ok: true,
      oauth_accounts: t.length > 0,
      oauth_link_pending: p.length > 0,
    }),
  );
  await pool.end();
}

main().catch((err) => {
  console.error(String(err && err.message ? err.message : err));
  process.exit(1);
});
