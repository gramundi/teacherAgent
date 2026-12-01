import pg from "pg";

export function createLessonStore(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL must be a valid Neon PostgreSQL connection string.");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname.endsWith(".neon.tech") ||
      !url.username || !url.pathname || url.pathname === "/") {
    throw new Error("DATABASE_URL must be a valid Neon PostgreSQL connection string.");
  }
  url.searchParams.set("sslmode", "verify-full");
  const pool = new pg.Pool({ connectionString: url.toString(), enableChannelBinding: true, max: 2 });
  pool.on("error", (error) => console.error("Lesson database connection failed:", databaseErrorCode(error)));

  let initialized;
  async function save({ id, topic, content }) {
    if (!initialized) {
      initialized = pool.query(`CREATE TABLE IF NOT EXISTS approved_lessons (
        id uuid PRIMARY KEY,
        topic text NOT NULL,
        content text NOT NULL,
        approved_at timestamptz NOT NULL DEFAULT now()
      )`).catch((error) => {
        initialized = undefined;
        throw error;
      });
    }
    await initialized;
    const result = await pool.query(
      "INSERT INTO approved_lessons (id, topic, content) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING RETURNING id",
      [id, topic, content],
    );
    return result.rowCount === 1;
  }
  return { save, close: () => pool.end() };
}

export function databaseErrorCode(error) {
  return typeof error?.code === "string" && /^[A-Z0-9_]{1,30}$/.test(error.code)
    ? error.code : "unknown error";
}
