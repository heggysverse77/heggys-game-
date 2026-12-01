// Config: Database connection pool configuration
import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const isRemoteDb =
  process.env.DATABASE_URL?.includes('supabase') ||
  process.env.DATABASE_URL?.includes('pooler.supabase.com') ||
  process.env.NODE_ENV === 'production';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/heggy_game',
  max: 20, // Max 20 concurrent connections
  idleTimeoutMillis: 30000,
  ssl: isRemoteDb ? { rejectUnauthorized: false } : undefined,
});

export const testDbConnection = async () => {
  try {
    const connection = await pool.connect();
    console.log('✅ PostgreSQL Database connected successfully!');
    connection.release();
  } catch (err) {
    console.error('❌ PostgreSQL Database connection error:', err);
  }
};

/**
 * Idempotent schema upgrades for databases created before a column existed.
 * Safe to run on every startup.
 */
export const ensureSchemaUpgrades = async () => {
  try {
    await pool.query(`
      ALTER TABLE games ADD COLUMN IF NOT EXISTS game_type VARCHAR(40) NOT NULL DEFAULT 'heggy_classic';
      ALTER TABLE games ADD COLUMN IF NOT EXISTS state JSONB NOT NULL DEFAULT '{}'::jsonb;
    `);
    console.log('✅ Schema upgrades applied (games.game_type, games.state)');
  } catch (err) {
    console.error('❌ Failed to apply schema upgrades:', err);
  }
};

export default pool;
