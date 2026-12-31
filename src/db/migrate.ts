import type { Database } from 'bun:sqlite'
import { db } from './sqlite.ts'

const CURRENT_SCHEMA_VERSION = 1
const BASELINE_NAME = 'baseline-current-schema'
const migration33Turns = new WeakMap<Database, { count: number; indexes: string[] }>()
const migration30SessionCounts = new WeakMap<Database, number>()

interface SchemaMigrationStep {
  version: number
  name: string
  precondition: (database: Database) => void
  apply: (database: Database) => void
  postcondition: (database: Database) => void
}

// Future schema changes belong here as numbered, independently verifiable steps.
// The current schema remains the v1 baseline; no historical transformation is
// fabricated for installations that predate this ledger.
export const FUTURE_MIGRATIONS: readonly SchemaMigrationStep[] = [
  {
    version: 2,
    name: 'chat-sessions',
    precondition: (database) => {
      const projects =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'projects'",
          )
          .get()?.count ?? 0
      if (projects !== 1) throw new Error('Migration 2 requires projects table')
    },
    apply: (database) => {
      database.exec(`
        CREATE TABLE chat_sessions (
          id         TEXT PRIMARY KEY,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          agent      TEXT NOT NULL CHECK(agent IN ('local', 'claude', 'opencode', 'codex', 'api')),
          mode       TEXT NOT NULL CHECK(mode IN ('chat', 'code')),
          title      TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX idx_chat_sessions_project_updated
          ON chat_sessions(project_id, updated_at DESC);

        CREATE TABLE chat_messages (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
          role       TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
          content    TEXT NOT NULL,
          model      TEXT,
          task_id    TEXT,
          ocr_used   TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX idx_chat_messages_session_id
          ON chat_messages(session_id, id);
      `)
    },
    postcondition: (database) => {
      const tables = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('chat_sessions', 'chat_messages') ORDER BY name",
        )
        .all()
        .map((row) => row.name)
      if (tables.join(',') !== 'chat_messages,chat_sessions') {
        throw new Error('Migration 2 did not create chat session tables')
      }
    },
  },
  {
    version: 3,
    name: 'eval-trials',
    precondition: (database) => {
      const runs =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'runs'",
          )
          .get()?.count ?? 0
      if (runs !== 1) throw new Error('Migration 3 requires runs table')
    },
    apply: (database) => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS eval_trials (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id       TEXT NOT NULL REFERENCES runs(id),
          eval_task_id TEXT NOT NULL,
          trial_index  INTEGER NOT NULL,
          batch_id     TEXT NOT NULL,
          config_json  TEXT NOT NULL,
          passed       INTEGER NOT NULL CHECK(passed IN (0, 1)),
          created_at   TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_eval_trials_task_batch
          ON eval_trials(eval_task_id, batch_id);
      `)
    },
    postcondition: (database) => {
      const table = database
        .query<{ count: number }, []>(
          "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'eval_trials'",
        )
        .get()?.count
      const index = database
        .query<{ count: number }, []>(
          "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'index' AND name = 'idx_eval_trials_task_batch'",
        )
        .get()?.count
      if (table !== 1 || index !== 1) {
        throw new Error('Migration 3 did not create eval_trials and its index')
      }
    },
  },
  {
    // R.4-bis (2026-09-07) — un mensaje assistant que creó una tarea "held"
    // (existingFiles, sin correr) solo guardaba su task_id plano; al recargar,
    // el cliente no podía distinguirla de una tarea normal ya en ejecución y
    // perdía el control inline [Ver]/[Cancelar]. Estas dos columnas persisten
    // lo que la respuesta en vivo ya conocía (chat.ts: autoTask.held/existingFiles).
    version: 4,
    name: 'chat-messages-held-task',
    precondition: (database) => {
      const messages =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'chat_messages'",
          )
          .get()?.count ?? 0
      if (messages !== 1) throw new Error('Migration 4 requires chat_messages table')
    },
    apply: (database) => {
      database.exec(`
        ALTER TABLE chat_messages ADD COLUMN task_held INTEGER;
        ALTER TABLE chat_messages ADD COLUMN existing_files TEXT;
      `)
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_messages)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('task_held') || !columns.includes('existing_files')) {
        throw new Error('Migration 4 did not add task_held/existing_files to chat_messages')
      }
    },
  },
  {
    // R.5 — a chat response, its evidence run and its persisted exchange are
    // one outcome. This ledger lets the handler claim that outcome before it
    // calls a provider, so a retried HTTP request cannot silently bill twice.
    version: 5,
    name: 'chat-turns',
    precondition: (database) => {
      const tables =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('chat_sessions', 'runs')",
          )
          .get()?.count ?? 0
      if (tables !== 2) throw new Error('Migration 5 requires chat_sessions and runs tables')
    },
    apply: (database) => {
      database.exec(`
        CREATE TABLE chat_turns (
          id                     TEXT PRIMARY KEY,
          session_id             TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
          project_id             TEXT,
          request_key            TEXT NOT NULL,
          input_fingerprint      TEXT NOT NULL,
          status                 TEXT NOT NULL CHECK(status IN ('pending','completed','failed','interrupted')),
          owner                  TEXT,
          owner_expires_at       TEXT,
          run_id                 TEXT REFERENCES runs(id),
          response_envelope_json TEXT,
          error                  TEXT,
          created_at             TEXT NOT NULL,
          updated_at             TEXT NOT NULL
        );
        CREATE UNIQUE INDEX idx_chat_turns_session_request_key ON chat_turns(session_id, request_key);
        CREATE INDEX idx_chat_turns_session_status ON chat_turns(session_id, status);
      `)
    },
    postcondition: (database) => {
      const objects = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE name IN ('chat_turns', 'idx_chat_turns_session_request_key', 'idx_chat_turns_session_status') ORDER BY name",
        )
        .all()
        .map((row) => row.name)
      if (
        objects.join(',') !==
        'chat_turns,idx_chat_turns_session_request_key,idx_chat_turns_session_status'
      ) {
        throw new Error('Migration 5 did not create chat_turns and its indexes')
      }
    },
  },
  {
    // R.5 (decisión 8, hallazgo #7) — un turno reclamado dos veces (el mismo
    // request_key con el lease vencido, reclamado de nuevo tras un reinicio o
    // una caída) volvía a ejecutar el bloque completo de creación de tarea:
    // SQLite+YAML+git+spawn no son una transacción, así que un segundo claim
    // creaba una SEGUNDA tarea para el mismo mensaje. Esta columna es la
    // reserva: se graba el task_id apenas createTaskRecord() tiene éxito,
    // ANTES de spawnTaskRun() — así incluso si el proceso muere entre crear
    // y correr, el próximo claim del mismo turno ve la reserva y no repite.
    version: 6,
    name: 'chat-turns-task-reservation',
    precondition: (database) => {
      const tables =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'chat_turns'",
          )
          .get()?.count ?? 0
      if (tables !== 1) throw new Error('Migration 6 requires chat_turns table')
    },
    apply: (database) => {
      database.exec('ALTER TABLE chat_turns ADD COLUMN task_id TEXT;')
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_turns)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('task_id')) {
        throw new Error('Migration 6 did not add task_id to chat_turns')
      }
    },
  },
  {
    version: 7,
    name: 'plan-items',
    precondition: (database) => {
      const schemaMigrations =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
          )
          .get()?.count ?? 0
      if (schemaMigrations !== 1) throw new Error('Migration 7 requires schema_migrations table')
    },
    apply: (database) => {
      database.exec(`
        CREATE TABLE plan_items (
          id          TEXT PRIMARY KEY,
          sprint      TEXT NOT NULL,
          block       TEXT,
          delegation  TEXT NOT NULL CHECK(delegation IN ('🧠','⚡','🔍')),
          title       TEXT NOT NULL,
          body        TEXT NOT NULL DEFAULT '',
          status      TEXT NOT NULL CHECK(status IN ('open','done')),
          commit_sha  TEXT,
          closed_at   TEXT,
          position    INTEGER NOT NULL,
          CHECK (status = 'open' OR commit_sha IS NOT NULL)
        );
        CREATE INDEX idx_plan_items_status ON plan_items(status, sprint);

        CREATE TABLE plan_item_deps (
          item_id    TEXT NOT NULL REFERENCES plan_items(id) ON DELETE CASCADE,
          depends_on TEXT NOT NULL REFERENCES plan_items(id) ON DELETE RESTRICT,
          PRIMARY KEY (item_id, depends_on),
          CHECK (item_id <> depends_on)
        );
      `)
    },
    postcondition: (database) => {
      const objects = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE name IN ('plan_items', 'plan_item_deps', 'idx_plan_items_status') ORDER BY name",
        )
        .all()
        .map((row) => row.name)
      if (objects.join(',') !== 'idx_plan_items_status,plan_item_deps,plan_items') {
        throw new Error('Migration 7 did not create plan item tables and index')
      }
    },
  },
  {
    version: 8,
    name: 'plan-doc-segments',
    precondition: (database) => {
      const planItems =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'plan_items'",
          )
          .get()?.count ?? 0
      if (planItems !== 1) throw new Error('Migration 8 requires plan_items table')
    },
    apply: (database) => {
      database.exec(`
        CREATE TABLE plan_doc_segments (
          doc       TEXT NOT NULL,
          position  INTEGER NOT NULL,
          kind      TEXT NOT NULL CHECK(kind IN ('prose', 'item')),
          text      TEXT,
          item_id   TEXT,
          PRIMARY KEY (doc, position),
          CHECK (
            (kind = 'prose' AND text IS NOT NULL AND item_id IS NULL)
            OR
            (kind = 'item' AND text IS NOT NULL AND item_id IS NOT NULL)
          )
        );
        CREATE INDEX idx_plan_doc_segments_doc_position
          ON plan_doc_segments(doc, position);
      `)
    },
    postcondition: (database) => {
      const table =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'plan_doc_segments'",
          )
          .get()?.count ?? 0
      if (table !== 1) throw new Error('Migration 8 did not create plan_doc_segments')
    },
  },
  {
    // AT.7 (2026-09-14) — algunas instalaciones registraron v4 con el cambio
    // ajeno `run-files-read`; el ledger impide reejecutar v4, pero el chat
    // actual necesita estas columnas para persistir cada intercambio. Esta
    // reparación es aditiva y deliberadamente conserva ese historial.
    version: 9,
    name: 'chat-messages-held-task-recovery',
    precondition: (database) => {
      const messages =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'chat_messages'",
          )
          .get()?.count ?? 0
      if (messages !== 1) throw new Error('Migration 9 requires chat_messages table')
    },
    apply: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_messages)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('task_held')) {
        database.exec('ALTER TABLE chat_messages ADD COLUMN task_held INTEGER')
      }
      if (!columns.includes('existing_files')) {
        database.exec('ALTER TABLE chat_messages ADD COLUMN existing_files TEXT')
      }
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_messages)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('task_held') || !columns.includes('existing_files')) {
        throw new Error('Migration 9 did not add task_held/existing_files to chat_messages')
      }
    },
  },
  {
    version: 10,
    name: 'runs-project-foreign-key',
    precondition: (database) => {
      const tables = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('projects','runs') ORDER BY name",
        )
        .all()
        .map((row) => row.name)
      if (tables.join(',') !== 'projects,runs')
        throw new Error('Migration 10 requires projects and runs tables')
      if (
        !database
          .query<{ name: string }, []>('PRAGMA table_info(runs)')
          .all()
          .some((row) => row.name === 'project_id')
      )
        database.exec('ALTER TABLE runs ADD COLUMN project_id TEXT')
    },
    apply: (database) => {
      const orphaned =
        database
          .query<{ count: number }, []>(
            'SELECT COUNT(*) AS count FROM runs WHERE project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects WHERE projects.id = runs.project_id)',
          )
          .get()?.count ?? 0
      database.run(
        'UPDATE runs SET project_id = NULL WHERE project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects WHERE projects.id = runs.project_id)',
      )
      database.exec(`CREATE TABLE runs_new (id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, prompt TEXT NOT NULL, task_class TEXT NOT NULL, model TEXT NOT NULL, provider TEXT NOT NULL, skill_id TEXT, allowed_outputs TEXT, files_attempted TEXT, files_authorized TEXT, files_blocked TEXT, checks_json TEXT, status TEXT NOT NULL, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, usd_cost REAL DEFAULT 0, elapsed_ms INTEGER DEFAULT 0, result TEXT, created_at TEXT NOT NULL, files_read TEXT, read_audit_json TEXT, task_id TEXT, snapshot_before TEXT, snapshot_after TEXT, qa_verdict TEXT, qa_reason TEXT, constitution_rules INTEGER, context_source TEXT, context_tokens INTEGER, embed_hits INTEGER, context_warnings_json TEXT, cost_breakdown_json TEXT, qa_model TEXT, file_diffs TEXT, adversarial_verdict TEXT, adversarial_reason TEXT, refuter_verdict TEXT, refuter_reason TEXT, skill_gates_json TEXT);
        INSERT INTO runs_new (id,project_id,prompt,task_class,model,provider,skill_id,allowed_outputs,files_attempted,files_authorized,files_blocked,checks_json,status,input_tokens,output_tokens,usd_cost,elapsed_ms,result,created_at,files_read,read_audit_json,task_id,snapshot_before,snapshot_after,qa_verdict,qa_reason,constitution_rules,context_source,context_tokens,embed_hits,context_warnings_json,cost_breakdown_json,qa_model,file_diffs,adversarial_verdict,adversarial_reason,refuter_verdict,refuter_reason,skill_gates_json) SELECT id,project_id,prompt,task_class,model,provider,skill_id,allowed_outputs,files_attempted,files_authorized,files_blocked,checks_json,status,input_tokens,output_tokens,usd_cost,elapsed_ms,result,created_at,files_read,read_audit_json,task_id,snapshot_before,snapshot_after,qa_verdict,qa_reason,constitution_rules,context_source,context_tokens,embed_hits,context_warnings_json,cost_breakdown_json,qa_model,file_diffs,adversarial_verdict,adversarial_reason,refuter_verdict,refuter_reason,skill_gates_json FROM runs;
        DROP TABLE runs; ALTER TABLE runs_new RENAME TO runs;`)
      console.error(`Migration 10: nulled ${orphaned} orphan runs.project_id`)
    },
    postcondition: (database) => {
      if (
        !database
          .query<{ table: string; from: string }, []>('PRAGMA foreign_key_list(runs)')
          .all()
          .some((fk) => fk.table === 'projects' && fk.from === 'project_id')
      )
        throw new Error('Migration 10 missing project FK')
    },
  },
  {
    version: 11,
    name: 'files-and-code-edges-project-foreign-keys',
    precondition: (database) => {
      const tables = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('projects','files','code_edges') ORDER BY name",
        )
        .all()
        .map((row) => row.name)
      if (tables.join(',') === 'projects') return
      if (tables.join(',') !== 'code_edges,files,projects')
        throw new Error('Migration 11 requires project graph tables')
      for (const [table, column] of [
        ['files', 'embedding'],
        ['files', 'project_id'],
        ['code_edges', 'project_id'],
      ]) {
        if (
          !database
            .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
            .all()
            .some((row) => row.name === column)
        )
          database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`)
      }
    },
    apply: (database) => {
      if (database.query('PRAGMA table_info(files)').all().length === 0) return
      const f =
        database
          .query<{ count: number }, []>(
            'SELECT COUNT(*) AS count FROM files WHERE project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects WHERE projects.id = CAST(files.project_id AS TEXT))',
          )
          .get()?.count ?? 0
      const e =
        database
          .query<{ count: number }, []>(
            'SELECT COUNT(*) AS count FROM code_edges WHERE project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects WHERE projects.id = CAST(code_edges.project_id AS TEXT))',
          )
          .get()?.count ?? 0
      database.exec(
        `UPDATE files SET project_id=NULL WHERE project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects WHERE projects.id=CAST(files.project_id AS TEXT)); UPDATE code_edges SET project_id=NULL WHERE project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects WHERE projects.id=CAST(code_edges.project_id AS TEXT)); CREATE TABLE files_new (id INTEGER PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, path TEXT NOT NULL, language TEXT NOT NULL, sha1 TEXT NOT NULL, size_bytes INTEGER NOT NULL, indexed_at TEXT NOT NULL, embedding TEXT, UNIQUE(project_id,path)); INSERT INTO files_new SELECT id,project_id,path,language,sha1,size_bytes,indexed_at,embedding FROM files; DROP TABLE files; ALTER TABLE files_new RENAME TO files; CREATE INDEX idx_files_project ON files(project_id); CREATE TABLE code_edges_new (id INTEGER PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, from_file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE, to_path TEXT NOT NULL, to_file_id INTEGER, kind TEXT NOT NULL, raw TEXT NOT NULL, UNIQUE(from_file_id,raw)); INSERT INTO code_edges_new SELECT id,project_id,from_file_id,to_path,to_file_id,kind,raw FROM code_edges; DROP TABLE code_edges; ALTER TABLE code_edges_new RENAME TO code_edges; CREATE INDEX idx_edges_from ON code_edges(from_file_id); CREATE INDEX idx_edges_to ON code_edges(to_file_id);`,
      )
      console.error(`Migration 11: nulled ${f} orphan files and ${e} orphan edges`)
    },
    postcondition: (database) => {
      const f = database
        .query<{ table: string; from: string }, []>('PRAGMA foreign_key_list(files)')
        .all()
      const e = database
        .query<{ table: string; from: string }, []>('PRAGMA foreign_key_list(code_edges)')
        .all()
      if (f.length === 0 && e.length === 0) return
      if (
        !f.some((x) => x.table === 'projects' && x.from === 'project_id') ||
        !e.some((x) => x.table === 'projects' && x.from === 'project_id')
      )
        throw new Error('Migration 11 missing project FKs')
    },
  },
  {
    version: 12,
    name: 'archived-chat-sessions',
    // Some historical fixtures predate chat-session tables. The migration
    // remains recorded there and becomes effective when the table exists.
    precondition: () => {},
    apply: (database) => {
      const table = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_sessions'",
        )
        .get()
      if (table) {
        database.exec('ALTER TABLE chat_sessions ADD COLUMN archived_at TEXT NULL')
        database.exec(
          'CREATE INDEX idx_chat_sessions_archived_project_updated ON chat_sessions(archived_at, project_id, updated_at DESC)',
        )
      }
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_sessions)')
        .all()
        .map((row) => row.name)
      if (columns.length > 0 && !columns.includes('archived_at')) {
        throw new Error('Migration 12 did not add chat_sessions.archived_at')
      }
    },
  },
  {
    version: 13,
    name: 'console-commands',
    // Some historical fixtures predate chat-session tables. Record the
    // migration there without fabricating a parent table, as migration 12
    // does; the console becomes effective once chat_sessions exists.
    precondition: () => {},
    apply: (database) => {
      const table = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_sessions'",
        )
        .get()
      if (!table) return
      database.exec(`
        CREATE TABLE console_commands (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
          cmd TEXT NOT NULL,
          exit_code INTEGER NOT NULL,
          stdout TEXT NOT NULL,
          stderr TEXT NOT NULL,
          timed_out INTEGER NOT NULL,
          elapsed_ms INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX idx_console_commands_session_id ON console_commands(session_id, id);
      `)
    },
    postcondition: (database) => {
      const sessionTable = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_sessions'",
        )
        .get()
      if (!sessionTable) return
      const objects = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE name IN ('console_commands', 'idx_console_commands_session_id') ORDER BY name",
        )
        .all()
        .map((row) => row.name)
      if (objects.join(',') !== 'console_commands,idx_console_commands_session_id') {
        throw new Error('Migration 13 did not create console_commands and its index')
      }
    },
  },
  {
    version: 14,
    name: 'chat-turn-details',
    precondition: (database) => {
      const tables = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('chat_messages', 'chat_turn_steps') ORDER BY name",
        )
        .all()
        .map((row) => row.name)
      if (tables.join(',') !== 'chat_messages,chat_turn_steps') {
        throw new Error('Migration 14 requires chat message and turn step tables')
      }
    },
    apply: (database) => {
      database.exec('ALTER TABLE chat_messages ADD COLUMN turn_id TEXT')
      database.exec(`
        CREATE TABLE chat_turn_steps_new (
          id          INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id  TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
          turn_id     TEXT NOT NULL REFERENCES chat_turns(id) ON DELETE CASCADE,
          seq         INTEGER NOT NULL,
          type        TEXT NOT NULL CHECK(type IN ('tool_use', 'text', 'step_finish', 'reasoning')),
          tool        TEXT,
          target      TEXT,
          added       INTEGER,
          removed     INTEGER,
          exit_code   INTEGER,
          ok          INTEGER CHECK(ok IS NULL OR ok IN (0, 1)),
          output      TEXT,
          detail      TEXT,
          duration_ms INTEGER,
          created_at  TEXT NOT NULL
        );
        INSERT INTO chat_turn_steps_new
          (id, session_id, turn_id, seq, type, tool, target, added, removed, exit_code, ok, output, detail, duration_ms, created_at)
          SELECT id, session_id, turn_id, seq, type, tool, target, added, removed, exit_code, ok, output, detail, duration_ms, created_at
          FROM chat_turn_steps;
        DROP TABLE chat_turn_steps;
        ALTER TABLE chat_turn_steps_new RENAME TO chat_turn_steps;
        CREATE INDEX idx_chat_turn_steps_session_seq
          ON chat_turn_steps(session_id, turn_id, seq, id);
      `)
    },
    postcondition: (database) => {
      const messageColumns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_messages)')
        .all()
        .map((row) => row.name)
      const tableSql = database
        .query<{ sql: string | null }, string>(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .get('chat_turn_steps')?.sql
      if (!messageColumns.includes('turn_id'))
        throw new Error('Migration 14 did not add chat_messages.turn_id')
      if (!tableSql?.includes("'reasoning'"))
        throw new Error('Migration 14 did not allow reasoning chat turn steps')
    },
  },
  {
    version: 15,
    name: 'soft-deleted-projects',
    precondition: (database) => {
      const projects =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'projects'",
          )
          .get()?.count ?? 0
      if (projects !== 1) throw new Error('Migration 15 requires projects table')
    },
    apply: (database) => {
      database.exec('ALTER TABLE projects ADD COLUMN removed_at TEXT')
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(projects)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('removed_at')) {
        throw new Error('Migration 15 did not add projects.removed_at')
      }
    },
  },
  {
    version: 16,
    name: 'codex-chat-thread',
    precondition: () => {},
    apply: (database) => {
      const table = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_sessions'",
        )
        .get()
      if (!table) return
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_sessions)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('codex_thread_id'))
        database.exec('ALTER TABLE chat_sessions ADD COLUMN codex_thread_id TEXT NULL')
      if (!columns.includes('codex_context_hash'))
        database.exec('ALTER TABLE chat_sessions ADD COLUMN codex_context_hash TEXT NULL')
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_sessions)')
        .all()
        .map((row) => row.name)
      if (
        columns.length > 0 &&
        (!columns.includes('codex_thread_id') || !columns.includes('codex_context_hash'))
      ) {
        throw new Error('Migration 16 did not add Codex chat thread columns')
      }
    },
  },
  {
    version: 17,
    name: 'associate-legacy-chat-users-with-turns',
    precondition: () => {},
    apply: (database) => {
      const requiredTables =
        database
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN ('chat_messages', 'chat_turns')",
          )
          .get()?.count ?? 0
      if (requiredTables !== 2) return
      database.exec(`
        UPDATE chat_messages AS user_message
        SET turn_id = (
          SELECT assistant_message.turn_id
          FROM chat_messages AS assistant_message
          WHERE assistant_message.session_id = user_message.session_id
            AND assistant_message.id = user_message.id + 1
            AND assistant_message.role = 'assistant'
            AND assistant_message.turn_id IS NOT NULL
        )
        WHERE user_message.role = 'user'
          AND user_message.turn_id IS NULL
          AND EXISTS (
            SELECT 1
            FROM chat_messages AS assistant_message
            WHERE assistant_message.session_id = user_message.session_id
              AND assistant_message.id = user_message.id + 1
              AND assistant_message.role = 'assistant'
              AND assistant_message.turn_id IS NOT NULL
          );
      `)
    },
    postcondition: () => {},
  },
  {
    version: 18,
    name: 'project-scope-instincts',
    precondition: () => {},
    apply: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(instincts)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('project_id'))
        database.exec(
          'ALTER TABLE instincts ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL',
        )
      database.exec(
        "DROP INDEX IF EXISTS idx_instincts_trigger_unique; CREATE UNIQUE INDEX IF NOT EXISTS idx_instincts_project_trigger ON instincts(COALESCE(project_id, ''), trigger); CREATE INDEX IF NOT EXISTS idx_instincts_project ON instincts(project_id)",
      )
    },
    postcondition: () => {},
  },
  {
    version: 19,
    name: 'orchestration-budgets',
    precondition: () => {},
    apply: (database) =>
      database.exec(`
      CREATE TABLE orchestration_runs (
        run_id TEXT PRIMARY KEY,
        project_id TEXT,
        parent_task_id TEXT NOT NULL,
        max_concurrent INTEGER NOT NULL CHECK(max_concurrent >= 1),
        max_total INTEGER NOT NULL CHECK(max_total >= 1),
        enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
        total INTEGER NOT NULL DEFAULT 0 CHECK(total >= 0),
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE orchestration_leases (
        run_id TEXT NOT NULL REFERENCES orchestration_runs(run_id) ON DELETE CASCADE,
        child_id TEXT NOT NULL,
        pid INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY(run_id, child_id)
      );
    `),
    postcondition: (database) => {
      const found = database
        .query<{ count: number }, []>(
          "SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name='orchestration_runs'",
        )
        .get()?.count
      if (found !== 1) throw new Error('Migration 19 did not create orchestration_runs')
    },
  },
  {
    version: 20,
    name: 'run-cache-token-counts',
    precondition: () => {},
    apply: (database) =>
      database.exec(`
      ALTER TABLE runs ADD COLUMN cache_read_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE runs ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;
    `),
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('cache_read_tokens') || !columns.includes('cache_write_tokens'))
        throw new Error('Migration 20 did not add run cache token columns')
    },
  },
  {
    version: 21,
    name: 'run-cli-session-id',
    precondition: () => {},
    apply: (database) => database.exec('ALTER TABLE runs ADD COLUMN cli_session_id TEXT;'),
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('cli_session_id'))
        throw new Error('Migration 21 did not add runs.cli_session_id')
    },
  },
  {
    version: 22,
    name: 'run-qa-criteria',
    precondition: () => {},
    apply: (database) => database.exec('ALTER TABLE runs ADD COLUMN qa_criteria_json TEXT;'),
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('qa_criteria_json'))
        throw new Error('Migration 22 did not add runs.qa_criteria_json')
    },
  },
  {
    version: 23,
    name: 'task-run-watch',
    precondition: () => {},
    apply: (database) =>
      database.exec(`
      CREATE TABLE IF NOT EXISTS task_run_watch (
        root TEXT NOT NULL,
        task_id TEXT NOT NULL,
        project_id TEXT,
        session_id TEXT,
        pid INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY(root, task_id)
      );
    `),
    postcondition: (database) => {
      const found = database
        .query<{ count: number }, []>(
          "SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name='task_run_watch'",
        )
        .get()?.count
      if (found !== 1) throw new Error('Migration 23 did not create task_run_watch')
    },
  },
  {
    // ERP.4.8: paso numerado y no safeAddColumn porque la migración 10 reconstruye `runs` con
    // lista fija de columnas y descartaría una columna añadida antes.
    version: 24,
    name: 'run-executor-reply',
    precondition: () => {},
    apply: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('executor_reply'))
        database.exec('ALTER TABLE runs ADD COLUMN executor_reply TEXT;')
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('executor_reply'))
        throw new Error('Migration 24 did not add runs.executor_reply')
    },
  },
  {
    // ERP.4.13: paso numerado y no safeAddColumn (misma razón que la 24: la 10 reconstruye tablas).
    version: 25,
    name: 'chat-message-task-report',
    precondition: () => {},
    apply: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_messages)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('task_report'))
        database.exec('ALTER TABLE chat_messages ADD COLUMN task_report TEXT;')
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_messages)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('task_report'))
        throw new Error('Migration 25 did not add chat_messages.task_report')
    },
  },
  {
    // AT.19.1: sesión del CLI de Claude por chat (`--resume`), como el hilo de Codex (migración 16).
    version: 26,
    name: 'claude-chat-session',
    precondition: () => {},
    apply: (database) => {
      const table = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_sessions'",
        )
        .get()
      if (!table) return
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_sessions)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('claude_session_id'))
        database.exec('ALTER TABLE chat_sessions ADD COLUMN claude_session_id TEXT NULL')
      if (!columns.includes('claude_context_hash'))
        database.exec('ALTER TABLE chat_sessions ADD COLUMN claude_context_hash TEXT NULL')
      if (!columns.includes('claude_message_count'))
        database.exec('ALTER TABLE chat_sessions ADD COLUMN claude_message_count INTEGER NULL')
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_sessions)')
        .all()
        .map((row) => row.name)
      if (
        columns.length > 0 &&
        (!columns.includes('claude_session_id') ||
          !columns.includes('claude_context_hash') ||
          !columns.includes('claude_message_count'))
      ) {
        throw new Error('Migration 26 did not add Claude chat session columns')
      }
    },
  },
  {
    // CX.6: contexto real del run (última llamada al modelo) y ventana que reporta el CLI.
    version: 27,
    name: 'runs-context-measured',
    precondition: () => {},
    apply: (database) => {
      const table = database
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'runs'",
        )
        .get()
      if (!table) return
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (!columns.includes('context_used_tokens'))
        database.exec('ALTER TABLE runs ADD COLUMN context_used_tokens INTEGER NULL')
      if (!columns.includes('context_window_tokens'))
        database.exec('ALTER TABLE runs ADD COLUMN context_window_tokens INTEGER NULL')
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (
        columns.length > 0 &&
        (!columns.includes('context_used_tokens') || !columns.includes('context_window_tokens'))
      ) {
        throw new Error('Migration 27 did not add runs context columns')
      }
    },
  },
  {
    // ERP.7.2a: paso numerado y no safeAddColumn (misma razón que la 24: la 10 reconstruye `runs`
    // con lista fija y, en una BD nueva, descarta la columna). Sin backfill: NULL = run previo.
    version: 28,
    name: 'run-commit-revert',
    precondition: () => {},
    apply: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (columns.length === 0) return
      for (const column of ['commit_sha', 'reverted_sha', 'reverted_at'])
        if (!columns.includes(column)) database.exec(`ALTER TABLE runs ADD COLUMN ${column} TEXT`)
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (
        columns.length > 0 &&
        !['commit_sha', 'reverted_sha', 'reverted_at'].every((column) => columns.includes(column))
      )
        throw new Error('Migration 28 did not add runs commit/revert columns')
    },
  },
  {
    version: 29,
    name: 'task-action-approvals',
    precondition: () => {},
    apply: (database) => {
      database.exec(`
        CREATE TABLE approval_runs (
          id TEXT PRIMARY KEY, project_id TEXT, task_id TEXT NOT NULL,
          owner_pid INTEGER NOT NULL, active INTEGER NOT NULL, grants TEXT NOT NULL
        );
        CREATE TABLE action_approvals (
          id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES approval_runs(id) ON DELETE CASCADE,
          request_json TEXT NOT NULL, decision TEXT
        );
        CREATE INDEX action_approvals_run ON action_approvals(run_id);
        CREATE TABLE approval_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id TEXT NOT NULL REFERENCES approval_runs(id) ON DELETE CASCADE,
          type TEXT NOT NULL, payload_json TEXT NOT NULL
        );
      `)
    },
    postcondition: (database) => {
      database.query('SELECT id FROM approval_runs LIMIT 1').all()
      database.query('SELECT id FROM action_approvals LIMIT 1').all()
      database.query('SELECT id FROM approval_events LIMIT 1').all()
    },
  },
  {
    version: 30,
    name: 'chat-sessions-agent-sin-lista',
    precondition: (database) => {
      const table = database
        .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_sessions'")
        .get()
      if (!table) return
      migration30SessionCounts.set(
        database,
        database.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM chat_sessions').get()
          ?.count ?? 0,
      )
    },
    apply: (database) => {
      if (!migration30SessionCounts.has(database)) return
      database.exec(`
        CREATE TABLE chat_sessions_new (
          id TEXT PRIMARY KEY,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          agent TEXT NOT NULL,
          mode TEXT NOT NULL CHECK(mode IN ('chat', 'code')),
          title TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          archived_at TEXT NULL,
          codex_thread_id TEXT NULL,
          codex_context_hash TEXT NULL,
          claude_session_id TEXT NULL,
          claude_context_hash TEXT NULL,
          claude_message_count INTEGER NULL
        );
        INSERT INTO chat_sessions_new
          (id, project_id, agent, mode, title, created_at, updated_at, archived_at,
           codex_thread_id, codex_context_hash, claude_session_id, claude_context_hash, claude_message_count)
          SELECT id, project_id, agent, mode, title, created_at, updated_at, archived_at,
           codex_thread_id, codex_context_hash, claude_session_id, claude_context_hash, claude_message_count
          FROM chat_sessions;
        DROP TABLE chat_sessions;
        ALTER TABLE chat_sessions_new RENAME TO chat_sessions;
        CREATE INDEX idx_chat_sessions_project_updated ON chat_sessions(project_id, updated_at DESC);
        CREATE INDEX idx_chat_sessions_archived_project_updated ON chat_sessions(archived_at, project_id, updated_at DESC);
      `)
    },
    postcondition: (database) => {
      const before = migration30SessionCounts.get(database)
      if (before === undefined) return
      const after = database
        .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM chat_sessions')
        .get()?.count
      if (before !== after) throw new Error('Migration 30 lost chat sessions')
      if (database.query('PRAGMA foreign_key_check').all().length > 0)
        throw new Error('Migration 30 violated foreign keys')
      migration30SessionCounts.delete(database)
    },
  },
  {
    version: 31,
    name: 'run-commit-base',
    precondition: () => {},
    apply: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(runs)').all()
      if (columns.length && !columns.some((column) => column.name === 'commit_base_sha'))
        database.exec('ALTER TABLE runs ADD COLUMN commit_base_sha TEXT')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(runs)').all()
      if (columns.length && !columns.some((column) => column.name === 'commit_base_sha'))
        throw new Error('Migration 31 did not add runs commit_base_sha')
    },
  },
  {
    version: 32,
    name: 'chat-turn-notices',
    precondition: () => {},
    apply: (database) => {
      database.exec(`
        CREATE TABLE chat_turn_steps_notices (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
          turn_id TEXT NOT NULL REFERENCES chat_turns(id) ON DELETE CASCADE,
          seq INTEGER NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('tool_use', 'text', 'step_finish', 'reasoning', 'notice')),
          tool TEXT, target TEXT, added INTEGER, removed INTEGER, exit_code INTEGER,
          ok INTEGER CHECK(ok IS NULL OR ok IN (0, 1)), output TEXT, detail TEXT,
          duration_ms INTEGER, created_at TEXT NOT NULL
        );
        INSERT INTO chat_turn_steps_notices SELECT * FROM chat_turn_steps;
        DROP TABLE chat_turn_steps;
        ALTER TABLE chat_turn_steps_notices RENAME TO chat_turn_steps;
        CREATE INDEX idx_chat_turn_steps_session_seq ON chat_turn_steps(session_id, turn_id, seq, id);
      `)
    },
    postcondition: (database) => {
      const row = database
        .query<{ sql: string }, []>("SELECT sql FROM sqlite_master WHERE name = 'chat_turn_steps'")
        .get()
      if (!row?.sql.includes("'notice'"))
        throw new Error('Migration 32 did not enable chat notices')
      if (database.query('PRAGMA foreign_key_check').all().length)
        throw new Error('Migration 32 violated foreign keys')
    },
  },
  {
    version: 33,
    name: 'chat-turn-cancelled',
    precondition: (database) => {
      const table = database
        .query("SELECT sql FROM sqlite_master WHERE name = 'chat_turns' AND type = 'table'")
        .get()
      if (!table) return
      migration33Turns.set(database, {
        count: database
          .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM chat_turns')
          .get()!.count,
        indexes: database
          .query<{ sql: string }, []>(
            "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'chat_turns' AND sql IS NOT NULL ORDER BY name",
          )
          .all()
          .map((row) => row.sql),
      })
    },
    apply: (database) => {
      if (!migration33Turns.has(database)) return
      const sql = database
        .query<{ sql: string }, []>("SELECT sql FROM sqlite_master WHERE name = 'chat_turns'")
        .get()!.sql
      database.exec(
        sql
          .replace(/CREATE TABLE ["`]?chat_turns["`]?/i, 'CREATE TABLE chat_turns_new')
          .replace("'interrupted'", "'interrupted','cancelled'"),
      )
      database.exec(
        'INSERT INTO chat_turns_new SELECT * FROM chat_turns; DROP TABLE chat_turns; ALTER TABLE chat_turns_new RENAME TO chat_turns;',
      )
      for (const sql of migration33Turns.get(database)!.indexes) database.exec(sql)
    },
    postcondition: (database) => {
      const before = migration33Turns.get(database)
      if (!before) return
      const after = database
        .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM chat_turns')
        .get()!.count
      const indexes = database
        .query<{ sql: string }, []>(
          "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'chat_turns' AND sql IS NOT NULL ORDER BY name",
        )
        .all()
        .map((row) => row.sql)
      const sql = database
        .query<{ sql: string }, []>("SELECT sql FROM sqlite_master WHERE name = 'chat_turns'")
        .get()!.sql
      if (
        after !== before.count ||
        JSON.stringify(indexes) !== JSON.stringify(before.indexes) ||
        !sql.includes("'cancelled'")
      )
        throw new Error('Migration 33 lost chat turns/indexes or did not enable cancelled')
      if (database.query('PRAGMA foreign_key_check').all().length)
        throw new Error('Migration 33 violated foreign keys')
      migration33Turns.delete(database)
    },
  },
  {
    version: 34,
    name: 'plan-items-without-delegation',
    precondition: () => {},
    apply: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(plan_items)').all()
      if (columns.some((column) => column.name === 'delegation'))
        database.exec('ALTER TABLE plan_items DROP COLUMN delegation')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(plan_items)').all()
      if (columns.some((column) => column.name === 'delegation'))
        throw new Error('Migration 34 did not remove plan_items delegation')
      if (database.query('PRAGMA foreign_key_check').all().length)
        throw new Error('Migration 34 violated foreign keys')
    },
  },
  {
    version: 35,
    name: 'run-step-notices',
    precondition: () => {},
    apply: (database) => {
      database.exec(`
        CREATE TABLE run_steps_notices (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('tool_use', 'text', 'step_finish', 'notice')),
          label TEXT NOT NULL,
          detail TEXT,
          cost_usd REAL,
          tokens_json TEXT,
          created_at TEXT NOT NULL
        );
        INSERT INTO run_steps_notices SELECT * FROM run_steps;
        DROP TABLE run_steps;
        ALTER TABLE run_steps_notices RENAME TO run_steps;
        CREATE INDEX idx_run_steps_task_id ON run_steps(task_id, seq);
      `)
    },
    postcondition: (database) => {
      const row = database
        .query<{ sql: string }, []>("SELECT sql FROM sqlite_master WHERE name = 'run_steps'")
        .get()
      if (!row?.sql.includes("'notice'"))
        throw new Error('Migration 35 did not enable run step notices')
    },
  },
  {
    version: 36,
    name: 'run-phase-skills',
    precondition: () => {},
    apply: (database) => {
      database.exec('ALTER TABLE runs ADD COLUMN phase_skills_json TEXT')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(runs)').all()
      if (!columns.some((column) => column.name === 'phase_skills_json'))
        throw new Error('Migration 36 did not add phase_skills_json')
    },
  },
  {
    version: 37,
    name: 'local-project-settings',
    precondition: (database) => {
      if (
        !database
          .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'")
          .get()
      )
        throw new Error('Migration 37 requires projects table')
    },
    apply: (database) => {
      for (const column of ['display_name', 'icon', 'base_branch', 'setup_script'])
        database.exec(`ALTER TABLE projects ADD COLUMN ${column} TEXT`)
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(projects)').all()
      for (const name of ['display_name', 'icon', 'base_branch', 'setup_script'])
        if (!columns.some((column) => column.name === name))
          throw new Error(`Migration 37 did not add projects.${name}`)
    },
  },
  {
    version: 38,
    name: 'run-failure-kind',
    precondition: () => {},
    apply: (database) => {
      database.exec('ALTER TABLE runs ADD COLUMN failure_kind TEXT')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(runs)').all()
      if (!columns.some((column) => column.name === 'failure_kind'))
        throw new Error('Migration 38 did not add failure_kind')
    },
  },
  {
    version: 39,
    name: 'project-owned-run-steps',
    precondition: () => {},
    apply: (database) => {
      database.exec('ALTER TABLE run_steps ADD COLUMN project_id TEXT')
      database.exec(
        'CREATE INDEX idx_run_steps_project_task_seq ON run_steps(project_id, task_id, seq)',
      )
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(run_steps)').all()
      if (!columns.some((column) => column.name === 'project_id'))
        throw new Error('Migration 39 did not add run_steps.project_id')
    },
  },
  {
    version: 40,
    name: 'chat-turn-resume-content',
    precondition: () => {},
    apply: (database) => {
      // Historical fixtures can record migration 5 without a chat_turns table.
      if (!database.query('PRAGMA table_info(chat_turns)').all().length) return
      database.exec('ALTER TABLE chat_turns ADD COLUMN user_content TEXT')
      database.exec('ALTER TABLE chat_turns ADD COLUMN has_attachments INTEGER NOT NULL DEFAULT 0')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(chat_turns)').all()
      if (!columns.length) return
      for (const name of ['user_content', 'has_attachments'])
        if (!columns.some((column) => column.name === name))
          throw new Error(`Migration 40 did not add chat_turns.${name}`)
    },
  },
  {
    version: 41,
    name: 'lesson-evidence-and-usage',
    precondition: () => {},
    apply: (database) => {
      for (const [table, name, definition] of [
        ['instincts', 'why', 'TEXT'],
        ['instincts', 'evidence_json', 'TEXT'],
        ['instincts', 'injected_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['instincts', 'last_injected_at', 'TEXT'],
        ['runs', 'instinct_ids_json', 'TEXT'],
      ]) {
        const columns = database.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all()
        if (!columns.some((column) => column.name === name))
          database.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`)
      }
    },
    postcondition: (database) => {
      for (const [table, names] of [
        ['instincts', ['why', 'evidence_json', 'injected_count', 'last_injected_at']],
        ['runs', ['instinct_ids_json']],
      ] as const) {
        const columns = database.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all()
        for (const name of names)
          if (!columns.some((column) => column.name === name))
            throw new Error(`Migration 41 did not add ${table}.${name}`)
      }
    },
  },
  {
    version: 42,
    name: 'lesson-lifecycle',
    precondition: () => {},
    apply: (database) => {
      for (const [name, definition] of [
        ['status', "TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','review','retired'))"],
        ['status_changed_at', 'TEXT'],
      ]) {
        const columns = database.query<{ name: string }, []>('PRAGMA table_info(instincts)').all()
        if (!columns.some((column) => column.name === name))
          database.exec(`ALTER TABLE instincts ADD COLUMN ${name} ${definition}`)
      }
      // Usage is only recorded since migration 41: the 60-day staleness clock starts now,
      // otherwise every pre-existing lesson would drop to review on the first list.
      database.run('UPDATE instincts SET status_changed_at = ? WHERE status_changed_at IS NULL', [
        new Date().toISOString(),
      ])
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(instincts)').all()
      for (const name of ['status', 'status_changed_at'])
        if (!columns.some((column) => column.name === name))
          throw new Error(`Migration 42 did not add instincts.${name}`)
    },
  },
  {
    version: 43,
    name: 'session-messages',
    precondition: () => {},
    apply: (database) => {
      database.exec(`CREATE TABLE session_messages (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
        from_session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        from_turn_id TEXT,
        to_session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
        content TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','approved','discarded')),
        created_at TEXT NOT NULL, decided_at TEXT, consumed_turn_id TEXT
      );
      CREATE INDEX session_messages_from_turn ON session_messages(from_turn_id);
      CREATE INDEX session_messages_inbound ON session_messages(to_session_id, status);`)
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(session_messages)')
        .all()
      for (const name of [
        'id',
        'project_id',
        'from_session_id',
        'from_turn_id',
        'to_session_id',
        'content',
        'status',
        'created_at',
        'decided_at',
        'consumed_turn_id',
      ])
        if (!columns.some((column) => column.name === name))
          throw new Error(`Migration 43 did not add session_messages.${name}`)
      const indexes = database
        .query<{ name: string }, []>('PRAGMA index_list(session_messages)')
        .all()
      for (const name of ['session_messages_from_turn', 'session_messages_inbound'])
        if (!indexes.some((index) => index.name === name))
          throw new Error(`Migration 43 did not add ${name}`)
    },
  },
  {
    version: 44,
    name: 'chat-cut-report',
    precondition: (database) => {
      if (
        !database
          .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'chat_messages'")
          .get()
      )
        throw new Error('Migration 44 requires chat_messages table')
    },
    apply: (database) => {
      database.exec('ALTER TABLE chat_messages ADD COLUMN cut_report TEXT')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(chat_messages)').all()
      if (!columns.some((column) => column.name === 'cut_report'))
        throw new Error('Migration 44 did not add chat_messages.cut_report')
    },
  },
  {
    version: 45,
    name: 'task-launches',
    precondition: (database) => {
      if (
        !database
          .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'task_run_watch'")
          .get()
      )
        throw new Error('Migration 45 requires task_run_watch table')
    },
    apply: (database) => {
      database.exec(`CREATE TABLE task_launches (
        id TEXT PRIMARY KEY, root TEXT NOT NULL, task_id TEXT NOT NULL, project_id TEXT,
        session_id TEXT, pid INTEGER NOT NULL, started_at TEXT NOT NULL,
        settled_at TEXT, outcome TEXT, reason TEXT
      );
      CREATE INDEX task_launches_task_started ON task_launches(root, task_id, started_at);
      ALTER TABLE task_run_watch ADD COLUMN launch_id TEXT;`)
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(task_launches)').all()
      for (const name of [
        'id',
        'root',
        'task_id',
        'project_id',
        'session_id',
        'pid',
        'started_at',
        'settled_at',
        'outcome',
        'reason',
      ])
        if (!columns.some((column) => column.name === name))
          throw new Error(`Migration 45 did not add task_launches.${name}`)
      if (
        !database
          .query<{ name: string }, []>('PRAGMA index_list(task_launches)')
          .all()
          .some((index) => index.name === 'task_launches_task_started')
      )
        throw new Error('Migration 45 did not add task_launches_task_started')
      if (
        !database
          .query<{ name: string }, []>('PRAGMA table_info(task_run_watch)')
          .all()
          .some((column) => column.name === 'launch_id')
      )
        throw new Error('Migration 45 did not add task_run_watch.launch_id')
    },
  },
  {
    // USO.78: roles efectivos (Ejecutor/Revisor) y archivos sin commit excluidos; NULL = run previo.
    version: 46,
    name: 'run-roles',
    precondition: () => {},
    apply: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(runs)')
        .all()
        .map((row) => row.name)
      if (columns.length > 0 && !columns.includes('roles_json'))
        database.exec('ALTER TABLE runs ADD COLUMN roles_json TEXT')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(runs)').all()
      if (columns.length > 0 && !columns.some((column) => column.name === 'roles_json'))
        throw new Error('Migration 46 did not add runs.roles_json')
    },
  },
  {
    version: 47,
    name: 'drop-unused-tables',
    precondition: () => {},
    apply: (database) => {
      database.exec(`
        DROP TABLE IF EXISTS orchestration_leases;
        DROP TABLE IF EXISTS code_edges;
        DROP TABLE IF EXISTS orchestration_runs;
        DROP TABLE IF EXISTS files;
        DROP TABLE IF EXISTS context_chunks;
        DROP TABLE IF EXISTS eval_trials;
      `)
    },
    postcondition: (database) => {
      const remaining = database
        .query(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('files', 'code_edges', 'context_chunks', 'orchestration_runs', 'orchestration_leases', 'eval_trials')",
        )
        .all()
      if (remaining.length > 0) throw new Error('Migration 47 did not drop unused tables')
    },
  },
  {
    // USO.96: último contexto enviado por sesión, para mandar solo lo que cambió al retomar.
    version: 48,
    name: 'chat-session-last-context',
    precondition: () => {},
    apply: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_sessions)')
        .all()
        .map((row) => row.name)
      if (columns.length === 0) return
      for (const name of ['last_context_system', 'last_context_head', 'last_context_at'])
        if (!columns.includes(name))
          database.exec(`ALTER TABLE chat_sessions ADD COLUMN ${name} TEXT NULL`)
    },
    postcondition: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_sessions)')
        .all()
        .map((row) => row.name)
      if (
        columns.length > 0 &&
        ['last_context_system', 'last_context_head', 'last_context_at'].some(
          (name) => !columns.includes(name),
        )
      )
        throw new Error('Migration 48 did not add chat_sessions.last_context_* columns')
    },
  },
  {
    version: 49,
    name: 'chat-session-last-context-worktree',
    precondition: () => {},
    apply: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(chat_sessions)').all()
      if (columns.length > 0 && !columns.some(({ name }) => name === 'last_context_worktree'))
        database.exec('ALTER TABLE chat_sessions ADD COLUMN last_context_worktree TEXT NULL')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(chat_sessions)').all()
      if (columns.length > 0 && !columns.some(({ name }) => name === 'last_context_worktree'))
        throw new Error('Migration 49 did not add chat_sessions.last_context_worktree')
    },
  },
  {
    version: 50,
    name: 'agent-activity-steps',
    precondition: () => {},
    apply: (database) => {
      database.exec(`
        CREATE TABLE chat_turn_steps_activity (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
          turn_id TEXT NOT NULL REFERENCES chat_turns(id) ON DELETE CASCADE,
          seq INTEGER NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('tool_use', 'text', 'step_finish', 'reasoning', 'notice', 'agent_activity')),
          tool TEXT, target TEXT, added INTEGER, removed INTEGER, exit_code INTEGER,
          ok INTEGER CHECK(ok IS NULL OR ok IN (0, 1)), output TEXT, detail TEXT,
          duration_ms INTEGER, created_at TEXT NOT NULL
        );
      `)
      // An older migration ledger can record chat_turns without the parent table.
      if (database.query('SELECT 1 FROM chat_turn_steps LIMIT 1').get()) {
        database.exec(`INSERT INTO chat_turn_steps_activity
          SELECT id, session_id, turn_id, seq, type, tool, target, added, removed, exit_code,
                 ok, output, detail, duration_ms, created_at FROM chat_turn_steps`)
      }
      database.exec(`
        DROP TABLE chat_turn_steps;
        ALTER TABLE chat_turn_steps_activity RENAME TO chat_turn_steps;
        CREATE INDEX idx_chat_turn_steps_session_seq ON chat_turn_steps(session_id, turn_id, seq, id);

        CREATE TABLE run_steps_activity (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('tool_use', 'text', 'step_finish', 'notice', 'agent_activity')),
          label TEXT NOT NULL,
          detail TEXT,
          cost_usd REAL,
          tokens_json TEXT,
          created_at TEXT NOT NULL,
          project_id TEXT
        );
        INSERT INTO run_steps_activity
          SELECT id, task_id, seq, type, label, detail, cost_usd, tokens_json, created_at, project_id FROM run_steps;
        DROP TABLE run_steps;
        ALTER TABLE run_steps_activity RENAME TO run_steps;
        CREATE INDEX idx_run_steps_task_id ON run_steps(task_id, seq);
        CREATE INDEX idx_run_steps_project_task_seq ON run_steps(project_id, task_id, seq);
      `)
    },
    postcondition: (database) => {
      for (const table of ['chat_turn_steps', 'run_steps']) {
        const row = database
          .query<{ sql: string }, [string]>('SELECT sql FROM sqlite_master WHERE name = ?')
          .get(table)
        if (!row?.sql.includes("'agent_activity'"))
          throw new Error(`Migration 50 did not enable activity in ${table}`)
      }
    },
  },
  {
    version: 51,
    name: 'run-unknown-cost',
    precondition: () => {},
    apply: (database) => {
      database.exec('ALTER TABLE runs ADD COLUMN usd_unknown INTEGER NOT NULL DEFAULT 0')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(runs)').all()
      if (!columns.some(({ name }) => name === 'usd_unknown'))
        throw new Error('Migration 51 did not add runs.usd_unknown')
    },
  },
  {
    version: 52,
    name: 'phase-steps',
    precondition: () => {},
    apply: (database) => {
      database.exec(`
        CREATE TABLE run_steps_phase (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          task_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('tool_use', 'text', 'step_finish', 'notice', 'agent_activity', 'phase')),
          label TEXT NOT NULL,
          detail TEXT,
          cost_usd REAL,
          tokens_json TEXT,
          created_at TEXT NOT NULL,
          project_id TEXT
        );
        INSERT INTO run_steps_phase
          SELECT id, task_id, seq, type, label, detail, cost_usd, tokens_json, created_at, project_id FROM run_steps;
        DROP TABLE run_steps;
        ALTER TABLE run_steps_phase RENAME TO run_steps;
        CREATE INDEX idx_run_steps_task_id ON run_steps(task_id, seq);
        CREATE INDEX idx_run_steps_project_task_seq ON run_steps(project_id, task_id, seq);
      `)
    },
    postcondition: (database) => {
      const row = database
        .query<{ sql: string }, []>("SELECT sql FROM sqlite_master WHERE name = 'run_steps'")
        .get()
      if (!row?.sql.includes("'phase'"))
        throw new Error('Migration 52 did not enable phase in run_steps')
    },
  },
  {
    version: 53,
    name: 'run-integrity',
    precondition: () => {},
    apply: (database) => {
      database.exec('ALTER TABLE runs ADD COLUMN integrity_json TEXT')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(runs)').all()
      if (!columns.some(({ name }) => name === 'integrity_json'))
        throw new Error('Migration 53 did not add runs.integrity_json')
    },
  },
  {
    version: 54,
    name: 'chat-followups',
    precondition: () => {},
    apply: (database) => {
      // Some historical ledgers record chat_turns before the table exists.
      if (database.query("SELECT 1 FROM sqlite_master WHERE name = 'chat_turns'").get()) {
        database.exec(`
          ALTER TABLE chat_turns ADD COLUMN origin TEXT;
          ALTER TABLE chat_turns ADD COLUMN agent TEXT;
        `)
      }
      database.exec(`
        CREATE TABLE chat_followups (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
          project_id TEXT,
          root TEXT NOT NULL,
          task_id TEXT NOT NULL,
          launch_id TEXT NOT NULL UNIQUE,
          outcome TEXT NOT NULL CHECK(outcome IN ('completed', 'failed', 'interrupted', 'blocked')),
          reason TEXT,
          task_status TEXT NOT NULL,
          evidence TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'delivered', 'skipped')),
          skip_reason TEXT,
          turn_id TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          delivered_at TEXT
        );
        CREATE INDEX idx_chat_followups_pending ON chat_followups(status, created_at, id);
        CREATE INDEX idx_chat_followups_task ON chat_followups(root, task_id, id);
      `)
    },
    postcondition: (database) => {
      if (!database.query("SELECT name FROM sqlite_master WHERE name = 'chat_followups'").get())
        throw new Error('Migration 54 did not create chat_followups')
    },
  },
  {
    version: 55,
    name: 'escapes',
    precondition: () => {},
    apply: (database) => {
      database.exec(`
        CREATE TABLE escapes (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          run_id TEXT,
          created_at TEXT NOT NULL,
          source TEXT NOT NULL,
          note TEXT NOT NULL
        );
        CREATE INDEX idx_escapes_project ON escapes(project_id, task_id);
      `)
    },
    postcondition: (database) => {
      if (!database.query("SELECT name FROM sqlite_master WHERE name = 'escapes'").get())
        throw new Error('Migration 55 did not create escapes')
    },
  },
  {
    version: 56,
    name: 'escape-scenarios',
    precondition: () => {},
    apply: (database) => {
      database.exec('ALTER TABLE escapes ADD COLUMN scenario_json TEXT')
    },
    postcondition: (database) => {
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(escapes)').all()
      if (!columns.some((column) => column.name === 'scenario_json'))
        throw new Error('Migration 56 did not add escapes.scenario_json')
    },
  },
  {
    version: 57,
    name: 'project-sessions-code',
    precondition: () => {},
    apply: (database) => {
      if (!database.query("SELECT 1 FROM sqlite_master WHERE name = 'chat_sessions'").get()) return
      database.exec(
        "UPDATE chat_sessions SET mode = 'code' WHERE project_id IS NOT NULL AND mode = 'chat'",
      )
    },
    postcondition: (database) => {
      if (!database.query("SELECT 1 FROM sqlite_master WHERE name = 'chat_sessions'").get()) return
      if (
        database
          .query("SELECT 1 FROM chat_sessions WHERE project_id IS NOT NULL AND mode = 'chat'")
          .get()
      )
        throw new Error('Migration 57 left project sessions in chat mode')
    },
  },
  {
    version: 58,
    name: 'chat-turn-checkpoints',
    precondition: () => {},
    apply: (database) => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS chat_turn_checkpoints (
          turn_id TEXT PRIMARY KEY REFERENCES chat_turns(id) ON DELETE CASCADE,
          tree_before TEXT NOT NULL,
          tree_after TEXT,
          head_before TEXT,
          head_after TEXT,
          raw INTEGER NOT NULL DEFAULT 0,
          files_json TEXT,
          undone_at TEXT,
          undone_tree TEXT,
          undone_json TEXT
        );
      `)
      const columns = database.query<{ name: string }, []>('PRAGMA table_info(chat_sessions)').all()
      if (columns.length > 0 && !columns.some(({ name }) => name === 'pending_file_notice'))
        database.exec('ALTER TABLE chat_sessions ADD COLUMN pending_file_notice TEXT')
    },
    postcondition: (database) => {
      if (!database.query("SELECT 1 FROM sqlite_master WHERE name = 'chat_turn_checkpoints'").get())
        throw new Error('Migration 58 did not create chat_turn_checkpoints')
    },
  },
  {
    version: 59,
    name: 'chat-turn-check',
    precondition: () => {},
    apply: (database) => {
      const columns = database
        .query<{ name: string }, []>('PRAGMA table_info(chat_turn_checkpoints)')
        .all()
      if (!columns.some(({ name }) => name === 'check_json'))
        database.exec('ALTER TABLE chat_turn_checkpoints ADD COLUMN check_json TEXT')
    },
    postcondition: (database) => {
      if (
        !database
          .query<{ name: string }, []>('PRAGMA table_info(chat_turn_checkpoints)')
          .all()
          .some(({ name }) => name === 'check_json')
      )
        throw new Error('Migration 59 did not add check_json')
    },
  },
]

function appliedVersions(database: Database): Set<number> {
  return new Set(
    database
      .query<{ version: number }, []>('SELECT version FROM schema_migrations ORDER BY version')
      .all()
      .map((row) => row.version),
  )
}

export function applyMigrationSteps(
  steps: readonly SchemaMigrationStep[] = FUTURE_MIGRATIONS,
  database: Database = db,
): void {
  const applied = appliedVersions(database)
  let expectedVersion = CURRENT_SCHEMA_VERSION + 1

  for (const step of steps) {
    if (!Number.isInteger(step.version) || step.version !== expectedVersion) {
      throw new Error(`Migration sequence must start at ${expectedVersion}`)
    }
    if (!step.name.trim()) throw new Error(`Migration ${step.version} requires a name`)
    expectedVersion += 1

    if (applied.has(step.version)) continue

    // The schema change and its evidence must commit together. Bun rolls the
    // transaction back if any contract check or the evidence insert throws.
    const rebuildsForeignKeyParents =
      step.version === 10 ||
      step.version === 11 ||
      step.version === 14 ||
      step.version === 30 ||
      step.version === 32 ||
      step.version === 33
    if (rebuildsForeignKeyParents) database.exec('PRAGMA foreign_keys = OFF')
    try {
      const applyStep = database.transaction(() => {
        step.precondition(database)
        step.apply(database)
        step.postcondition(database)
        database.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [
          step.version,
          step.name,
          new Date().toISOString(),
        ])
      })
      applyStep()
    } finally {
      if (rebuildsForeignKeyParents) database.exec('PRAGMA foreign_keys = ON')
    }
    applied.add(step.version)
  }
}

export function rebuildMemoryFts(database: Database = db): boolean {
  try {
    database.exec(`INSERT INTO memory_fts(memory_fts) VALUES('rebuild')`)
    return true
  } catch {
    return false
  }
}

export function runMigrations(): void {
  // L.5.7.1 — metadata de linaje. La baseline se registra al final, después
  // de que todas las tablas/columnas actuales hayan sido comprobadas.
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `)

  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id          TEXT PRIMARY KEY,
      path        TEXT UNIQUE NOT NULL,
      stack_profile JSON NOT NULL,
      agents_md   TEXT NOT NULL,
      last_updated TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runs (
      id              TEXT PRIMARY KEY,
      project_id      TEXT,
      prompt          TEXT NOT NULL,
      task_class      TEXT NOT NULL,
      model           TEXT NOT NULL,
      provider        TEXT NOT NULL,
      skill_id        TEXT,
      allowed_outputs TEXT,           -- JSON array of declared output paths
      files_attempted TEXT,           -- JSON array
      files_authorized TEXT,          -- JSON array
      files_blocked   TEXT,           -- JSON array — non-empty = contract violation
      checks_json     TEXT,           -- JSON array of deterministic check results
      status          TEXT NOT NULL,  -- 'done' | 'blocked' | 'failed'
      input_tokens    INTEGER DEFAULT 0,
      output_tokens   INTEGER DEFAULT 0,
      usd_cost        REAL DEFAULT 0,
      elapsed_ms      INTEGER DEFAULT 0,
      result          TEXT,
      created_at      TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memory_entries (
      id          TEXT PRIMARY KEY,
      project_id  TEXT NOT NULL,
      topic_key   TEXT NOT NULL,
      scope       TEXT NOT NULL DEFAULT 'session',
      content     TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL,
      UNIQUE(project_id, topic_key)
    );
    CREATE INDEX IF NOT EXISTS idx_memory_project_scope ON memory_entries(project_id, scope);
  `)

  // ALTER TABLE guards — add missing columns to existing DBs without dropping data
  const safeAddColumn = (table: string, column: string, def: string) => {
    const cols = db
      .query<{ name: string }, string>(`PRAGMA table_info(${table})`)
      .all(table)
      .map((r) => r.name)
    if (!cols.includes(column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`)
    }
  }
  safeAddColumn('runs', 'skill_id', 'TEXT')
  safeAddColumn('runs', 'project_id', 'TEXT')
  safeAddColumn('runs', 'allowed_outputs', 'TEXT')
  safeAddColumn('runs', 'files_attempted', 'TEXT')
  safeAddColumn('runs', 'files_authorized', 'TEXT')
  safeAddColumn('runs', 'files_blocked', 'TEXT')
  safeAddColumn('runs', 'files_read', 'TEXT')
  safeAddColumn('runs', 'read_audit_json', 'TEXT')
  safeAddColumn('runs', 'status', "TEXT NOT NULL DEFAULT 'done'")
  safeAddColumn('runs', 'task_id', 'TEXT')
  safeAddColumn('runs', 'snapshot_before', 'TEXT') // JSON {path: sha1}
  safeAddColumn('runs', 'snapshot_after', 'TEXT') // JSON {path: sha1}
  safeAddColumn('runs', 'qa_verdict', 'TEXT') // 'pass' | 'fail'
  safeAddColumn('runs', 'qa_reason', 'TEXT')
  safeAddColumn('runs', 'checks_json', 'TEXT')
  safeAddColumn('runs', 'constitution_rules', 'INTEGER') // S17: number of rules loaded, null if no CONSTITUTION.md
  safeAddColumn('runs', 'context_source', 'TEXT') // S18: origen del contexto de la tarea
  safeAddColumn('runs', 'context_tokens', 'INTEGER') // S18: estimated token count of context used
  safeAddColumn('runs', 'embed_hits', 'INTEGER') // S24.5: count of embedding-suggested files used in this run
  safeAddColumn('runs', 'context_warnings_json', 'TEXT') // S27.4: JSON array of ContextWarning[] fired during this run
  safeAddColumn('runs', 'cost_breakdown_json', 'TEXT') // S35.3: JSON array of CostBreakdownEntry[]
  safeAddColumn('runs', 'qa_model', 'TEXT') // F2.5: judge model resolved by resolveQAJudge(), distinct from executor `model` column
  safeAddColumn('runs', 'file_diffs', 'TEXT') // v0.12/C: JSON array of FileDiffEntry[] (docs/done/design/diff-review-design.md) — NULL para runs previos a este cambio, sin backfill
  safeAddColumn('runs', 'adversarial_verdict', 'TEXT') // K.4b: 'VERIFIED' | 'CAVEATS' | 'REFUTED' | NULL (opt-in, NULL si adversarialQA no está activado)
  safeAddColumn('runs', 'adversarial_reason', 'TEXT') // K.4b: razón del segundo juez adversarial
  safeAddColumn('runs', 'refuter_verdict', 'TEXT') // X.2 (IDEAS #33): 'CONFIRMED' | 'REFUTED' | NULL (opt-in, NULL si refuterQA no está activado)
  safeAddColumn('runs', 'refuter_reason', 'TEXT') // X.2 (IDEAS #33): razón del refuter
  safeAddColumn('runs', 'skill_gates_json', 'TEXT') // O.3: JSON [{id, candidate, applied, reason}] de resolveGates() — NULL si el run nunca llegó al stage de QA (distinto de "ninguna gate aplicaba", que es un array con applied:false)

  // S26.3 — memory conflict detection records
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_conflicts (
      id          TEXT PRIMARY KEY,
      entry_a_id  TEXT NOT NULL REFERENCES memory_entries(id),
      entry_b_id  TEXT NOT NULL REFERENCES memory_entries(id),
      relation    TEXT NOT NULL,
      confidence  TEXT NOT NULL,
      resolved_at TEXT,
      created_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memory_conflicts_unresolved
      ON memory_conflicts(resolved_at);
    CREATE INDEX IF NOT EXISTS idx_memory_conflicts_entry_a
      ON memory_conflicts(entry_a_id);
    CREATE INDEX IF NOT EXISTS idx_memory_conflicts_entry_b
      ON memory_conflicts(entry_b_id);
  `)

  // S26.1 — FTS5 virtual table + sync triggers for BM25 conflict detection
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
      content,
      topic_key,
      content='memory_entries',
      content_rowid='rowid'
    );

    CREATE TRIGGER IF NOT EXISTS memory_fts_ai
    AFTER INSERT ON memory_entries BEGIN
      INSERT INTO memory_fts(rowid, content, topic_key)
      VALUES (new.rowid, new.content, new.topic_key);
    END;

    CREATE TRIGGER IF NOT EXISTS memory_fts_au
    AFTER UPDATE ON memory_entries BEGIN
      INSERT INTO memory_fts(memory_fts, rowid, content, topic_key)
      VALUES ('delete', old.rowid, old.content, old.topic_key);
      INSERT INTO memory_fts(rowid, content, topic_key)
      VALUES (new.rowid, new.content, new.topic_key);
    END;

    CREATE TRIGGER IF NOT EXISTS memory_fts_ad
    AFTER DELETE ON memory_entries BEGIN
      INSERT INTO memory_fts(memory_fts, rowid, content, topic_key)
      VALUES ('delete', old.rowid, old.content, old.topic_key);
    END;
  `)

  // B.1 (Mes 18) — instrumentación de chat-create-task-bar: registra, por mensaje
  // enviado, si la barra de 3+ mensajes se mostró y si el usuario terminó
  // usándola. Gate de evidencia antes de escribir el clasificador semántico
  // (ver docs/done/design/chat-task-detection-design.md) — sin esto no hay forma de saber
  // si la heurística de conteo genera falsos negativos reales o es solo una
  // sospecha.
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_task_bar_events (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      kind        TEXT NOT NULL CHECK(kind IN ('message', 'click')),
      message     TEXT,
      history_len INTEGER,
      bar_shown   INTEGER,
      created_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_task_bar_events_kind ON chat_task_bar_events(kind);
  `)

  // S33.1 — instincts table
  db.exec(`
    CREATE TABLE IF NOT EXISTS instincts (
      id          TEXT PRIMARY KEY,
      trigger     TEXT NOT NULL,
      action      TEXT NOT NULL,
      confidence  REAL NOT NULL CHECK(confidence >= 0 AND confidence <= 1),
      source      TEXT NOT NULL CHECK(source IN ('manual', 'auto')),
      verified    INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_instincts_verified ON instincts(verified);
    CREATE INDEX IF NOT EXISTS idx_instincts_confidence ON instincts(confidence);
    DROP INDEX IF EXISTS idx_instincts_trigger_unique;
  `)

  // G.3.3 — pasos en vivo de los executors CLI (external/opencode). Keyeado
  // por task_id, NO run_id: insertRun() solo crea la fila de `runs` al final
  // del run (ver harness.ts), pero el chat conoce el task_id desde que lo
  // auto-crea — es lo único disponible mientras el CLI todavía está corriendo.
  db.exec(`
    CREATE TABLE IF NOT EXISTS run_steps (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id     TEXT NOT NULL,
      seq         INTEGER NOT NULL,
      type        TEXT NOT NULL CHECK(type IN ('tool_use', 'text', 'step_finish', 'notice')),
      label       TEXT NOT NULL,
      detail      TEXT,
      cost_usd    REAL,
      tokens_json TEXT,
      created_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_run_steps_task_id ON run_steps(task_id, seq);

    CREATE TABLE IF NOT EXISTS chat_turn_steps (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id  TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      turn_id     TEXT NOT NULL REFERENCES chat_turns(id) ON DELETE CASCADE,
      seq         INTEGER NOT NULL,
      type        TEXT NOT NULL CHECK(type IN ('tool_use', 'text', 'step_finish')),
      tool        TEXT,
      target      TEXT,
      added       INTEGER,
      removed     INTEGER,
      exit_code   INTEGER,
      ok          INTEGER CHECK(ok IS NULL OR ok IN (0, 1)),
      output      TEXT,
      detail      TEXT,
      duration_ms INTEGER,
      created_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_turn_steps_session_seq
      ON chat_turn_steps(session_id, turn_id, seq, id);
  `)

  // Rebuild FTS5 index on every startup — keeps index consistent if rows were
  // inserted before triggers existed (first migration) or after corruption.
  // Idempotent and fast for the small memory tables this tool uses.
  rebuildMemoryFts()

  // Existing installations have no historical migration ledger. Record one
  // honest baseline only after the current schema has completed successfully;
  // future numbered migrations will extend this ledger instead of pretending
  // that CREATE IF NOT EXISTS is a historical migration system.
  const applied =
    db.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM schema_migrations').get()
      ?.count ?? 0
  if (applied === 0) {
    db.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [
      CURRENT_SCHEMA_VERSION,
      BASELINE_NAME,
      new Date().toISOString(),
    ])
  }

  applyMigrationSteps()
}
