import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  GameState,
  HiddenKpLogEntry,
  LlmConfig,
  NarrativeMessage,
  ResolvePublicCheckRequest,
  SaveBranchNode,
  SessionSummary,
  TravelActionRequest,
} from '@coc-kp/shared';

export type BranchTurnTrigger =
  | {
      kind: 'opening';
      /** Clean deterministic base state right before opening LLM call (for idempotent opening rerolls). */
      baseState?: GameState;
    }
  | {
      kind: 'action';
      input: string;
      targetCompanionId?: string;
    }
  | {
      kind: 'travel';
      req: TravelActionRequest;
    }
  | {
      kind: 'check_resolve';
      req: ResolvePublicCheckRequest;
    }
  | {
      kind: 'companion_chat';
      companionId: string;
      message: string;
      hookId?: string;
    };

export interface StoredBranchSnapshot {
  node: SaveBranchNode;
  gameState: GameState;
  messages: NarrativeMessage[];
  hiddenKpLogs: HiddenKpLogEntry[];
  turnTrigger?: BranchTurnTrigger;
}

export interface TokenUsageRecord {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
}

export interface SessionTokenStats {
  lastTurn: TokenUsageRecord;
  total: TokenUsageRecord;
}

export class EngineDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        module_id TEXT NOT NULL,
        module_title TEXT NOT NULL,
        investigator_name TEXT NOT NULL,
        occupation_name TEXT NOT NULL,
        current_branch_node_id TEXT NOT NULL,
        turn_index INTEGER NOT NULL DEFAULT 0,
        clock_label TEXT NOT NULL,
        location_label TEXT NOT NULL,
        investigator_json TEXT NOT NULL,
        total_prompt_tokens INTEGER NOT NULL DEFAULT 0,
        total_completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_cached_tokens INTEGER NOT NULL DEFAULT 0,
        last_prompt_tokens INTEGER NOT NULL DEFAULT 0,
        last_completion_tokens INTEGER NOT NULL DEFAULT 0,
        last_cached_tokens INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS branch_nodes (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        parent_node_id TEXT,
        label TEXT NOT NULL,
        kind TEXT NOT NULL,
        turn_index INTEGER NOT NULL,
        clock_label TEXT NOT NULL,
        location_name TEXT NOT NULL,
        game_state_json TEXT NOT NULL,
        messages_json TEXT NOT NULL,
        hidden_kp_logs_json TEXT NOT NULL,
        turn_trigger_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(session_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_branch_nodes_session
        ON branch_nodes(session_id, turn_index, created_at);
    `);

    this.migrateSchemaLosslessly();
  }

  /**
   * Non-destructive migration for existing user SQLite files (e.g. data/engine.sqlite).
   * Never drops tables or modifies existing rows.
   */
  private migrateSchemaLosslessly(): void {
    const columns = this.db
      .prepare('PRAGMA table_info(branch_nodes)')
      .all() as Array<{ name: string }>;
    const colNames = new Set(columns.map((c) => c.name));
    if (!colNames.has('turn_trigger_json')) {
      this.db.exec('ALTER TABLE branch_nodes ADD COLUMN turn_trigger_json TEXT;');
    }
  }

  close(): void {
    this.db.close();
  }

  // --------------------------------------------------------------------------
  // LLM Settings
  // --------------------------------------------------------------------------

  getLlmConfig(): LlmConfig | null {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('llm_config') as { value_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value_json) as LlmConfig;
    } catch {
      return null;
    }
  }

  saveLlmConfig(config: LlmConfig): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run('llm_config', JSON.stringify(config), now);
  }

  // --------------------------------------------------------------------------
  // Sessions & Branch Timeline Nodes
  // --------------------------------------------------------------------------

  createSessionWithInitialBranch(params: {
    moduleTitle: string;
    snapshot: StoredBranchSnapshot;
  }): void {
    const { moduleTitle, snapshot } = params;
    const { node, gameState } = snapshot;
    const now = node.createdAt;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO sessions (
            session_id, module_id, module_title, investigator_name, occupation_name,
            current_branch_node_id, turn_index, clock_label, location_label,
            investigator_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          gameState.sessionId,
          gameState.moduleId,
          moduleTitle,
          gameState.investigator.name,
          gameState.investigator.occupationName,
          node.id,
          gameState.turnIndex,
          node.clockLabel,
          node.locationName,
          JSON.stringify(gameState.investigator),
          now,
          now
        );

      this.insertBranchNodeStatement(snapshot);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private insertBranchNodeStatement(snapshot: StoredBranchSnapshot): void {
    const { node, gameState, messages, hiddenKpLogs, turnTrigger } = snapshot;
    this.db
      .prepare(
        `INSERT INTO branch_nodes (
          id, session_id, parent_node_id, label, kind, turn_index,
          clock_label, location_name, game_state_json, messages_json,
          hidden_kp_logs_json, turn_trigger_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        node.id,
        node.sessionId,
        node.parentNodeId,
        node.label,
        node.kind,
        node.turnIndex,
        node.clockLabel,
        node.locationName,
        JSON.stringify(gameState),
        JSON.stringify(messages),
        JSON.stringify(hiddenKpLogs),
        turnTrigger ? JSON.stringify(turnTrigger) : null,
        node.createdAt
      );
  }

  appendBranchNode(snapshot: StoredBranchSnapshot, tokenDelta?: TokenUsageRecord): void {
    const { node, gameState } = snapshot;
    const now = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.insertBranchNodeStatement(snapshot);
      this.db
        .prepare(
          `UPDATE sessions SET
            current_branch_node_id = ?,
            turn_index = ?,
            clock_label = ?,
            location_label = ?,
            investigator_json = ?,
            total_prompt_tokens = total_prompt_tokens + ?,
            total_completion_tokens = total_completion_tokens + ?,
            total_cached_tokens = total_cached_tokens + ?,
            last_prompt_tokens = CASE WHEN ? > 0 THEN ? ELSE last_prompt_tokens END,
            last_completion_tokens = CASE WHEN ? > 0 THEN ? ELSE last_completion_tokens END,
            last_cached_tokens = CASE WHEN ? > 0 THEN ? ELSE last_cached_tokens END,
            updated_at = ?
          WHERE session_id = ?`
        )
        .run(
          node.id,
          gameState.turnIndex,
          node.clockLabel,
          node.locationName,
          JSON.stringify(gameState.investigator),
          tokenDelta?.promptTokens ?? 0,
          tokenDelta?.completionTokens ?? 0,
          tokenDelta?.cachedTokens ?? 0,
          tokenDelta ? 1 : 0,
          tokenDelta?.promptTokens ?? 0,
          tokenDelta ? 1 : 0,
          tokenDelta?.completionTokens ?? 0,
          tokenDelta ? 1 : 0,
          tokenDelta?.cachedTokens ?? 0,
          now,
          node.sessionId
        );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  updateCurrentBranchInPlace(snapshot: StoredBranchSnapshot, tokenDelta?: TokenUsageRecord): void {
    const { node, gameState, messages, hiddenKpLogs, turnTrigger } = snapshot;
    const now = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `UPDATE branch_nodes SET
            turn_index = ?,
            clock_label = ?,
            location_name = ?,
            game_state_json = ?,
            messages_json = ?,
            hidden_kp_logs_json = ?,
            turn_trigger_json = COALESCE(?, turn_trigger_json)
          WHERE id = ? AND session_id = ?`
        )
        .run(
          node.turnIndex,
          node.clockLabel,
          node.locationName,
          JSON.stringify(gameState),
          JSON.stringify(messages),
          JSON.stringify(hiddenKpLogs),
          turnTrigger ? JSON.stringify(turnTrigger) : null,
          node.id,
          node.sessionId
        );

      this.db
        .prepare(
          `UPDATE sessions SET
            turn_index = ?,
            clock_label = ?,
            location_label = ?,
            investigator_json = ?,
            total_prompt_tokens = total_prompt_tokens + ?,
            total_completion_tokens = total_completion_tokens + ?,
            total_cached_tokens = total_cached_tokens + ?,
            last_prompt_tokens = CASE WHEN ? > 0 THEN ? ELSE last_prompt_tokens END,
            last_completion_tokens = CASE WHEN ? > 0 THEN ? ELSE last_completion_tokens END,
            last_cached_tokens = CASE WHEN ? > 0 THEN ? ELSE last_cached_tokens END,
            updated_at = ?
          WHERE session_id = ?`
        )
        .run(
          gameState.turnIndex,
          node.clockLabel,
          node.locationName,
          JSON.stringify(gameState.investigator),
          tokenDelta?.promptTokens ?? 0,
          tokenDelta?.completionTokens ?? 0,
          tokenDelta?.cachedTokens ?? 0,
          tokenDelta ? 1 : 0,
          tokenDelta?.promptTokens ?? 0,
          tokenDelta ? 1 : 0,
          tokenDelta?.completionTokens ?? 0,
          tokenDelta ? 1 : 0,
          tokenDelta?.cachedTokens ?? 0,
          now,
          node.sessionId
        );
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  switchCurrentBranchNode(sessionId: string, branchNodeId: string): StoredBranchSnapshot | null {
    const target = this.getBranchSnapshot(sessionId, branchNodeId);
    if (!target) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE sessions SET
          current_branch_node_id = ?,
          turn_index = ?,
          clock_label = ?,
          location_label = ?,
          investigator_json = ?,
          updated_at = ?
        WHERE session_id = ?`
      )
      .run(
        target.node.id,
        target.gameState.turnIndex,
        target.node.clockLabel,
        target.node.locationName,
        JSON.stringify(target.gameState.investigator),
        now,
        sessionId
      );
    return target;
  }

  listSessions(): SessionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT session_id, module_id, module_title, investigator_name, occupation_name,
                turn_index, clock_label, location_label, updated_at, created_at
         FROM sessions
         ORDER BY updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      sessionId: String(r.session_id),
      moduleId: String(r.module_id),
      moduleTitle: String(r.module_title),
      investigatorName: String(r.investigator_name),
      occupationName: String(r.occupation_name),
      turnIndex: Number(r.turn_index),
      clockLabel: String(r.clock_label),
      locationLabel: String(r.location_label),
      updatedAt: String(r.updated_at),
      createdAt: String(r.created_at),
    }));
  }

  getCurrentSnapshot(sessionId: string): StoredBranchSnapshot | null {
    const sessionRow = this.db
      .prepare('SELECT current_branch_node_id FROM sessions WHERE session_id = ?')
      .get(sessionId) as { current_branch_node_id: string } | undefined;
    if (!sessionRow) return null;
    return this.getBranchSnapshot(sessionId, sessionRow.current_branch_node_id);
  }

  getBranchSnapshot(sessionId: string, branchNodeId: string): StoredBranchSnapshot | null {
    const row = this.db
      .prepare(
        `SELECT id, session_id, parent_node_id, label, kind, turn_index,
                clock_label, location_name, game_state_json, messages_json,
                hidden_kp_logs_json, turn_trigger_json, created_at
         FROM branch_nodes
         WHERE session_id = ? AND id = ?`
      )
      .get(sessionId, branchNodeId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const node: SaveBranchNode = {
      id: String(row.id),
      sessionId: String(row.session_id),
      parentNodeId: row.parent_node_id ? String(row.parent_node_id) : null,
      label: String(row.label),
      kind: String(row.kind) as SaveBranchNode['kind'],
      turnIndex: Number(row.turn_index),
      clockLabel: String(row.clock_label),
      locationName: String(row.location_name),
      createdAt: String(row.created_at),
    };

    let turnTrigger: BranchTurnTrigger | undefined;
    if (typeof row.turn_trigger_json === 'string' && row.turn_trigger_json.trim()) {
      try {
        turnTrigger = JSON.parse(row.turn_trigger_json) as BranchTurnTrigger;
      } catch {
        turnTrigger = undefined;
      }
    }

    return {
      node,
      gameState: JSON.parse(String(row.game_state_json)) as GameState,
      messages: JSON.parse(String(row.messages_json)) as NarrativeMessage[],
      hiddenKpLogs: JSON.parse(String(row.hidden_kp_logs_json)) as HiddenKpLogEntry[],
      turnTrigger,
    };
  }

  listBranches(sessionId: string): SaveBranchNode[] {
    const rows = this.db
      .prepare(
        `SELECT id, session_id, parent_node_id, label, kind, turn_index,
                clock_label, location_name, created_at
         FROM branch_nodes
         WHERE session_id = ?
         ORDER BY created_at ASC`
      )
      .all(sessionId) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      sessionId: String(row.session_id),
      parentNodeId: row.parent_node_id ? String(row.parent_node_id) : null,
      label: String(row.label),
      kind: String(row.kind) as SaveBranchNode['kind'],
      turnIndex: Number(row.turn_index),
      clockLabel: String(row.clock_label),
      locationName: String(row.location_name),
      createdAt: String(row.created_at),
    }));
  }

  getTokenStats(sessionId: string): SessionTokenStats {
    const row = this.db
      .prepare(
        `SELECT total_prompt_tokens, total_completion_tokens, total_cached_tokens,
                last_prompt_tokens, last_completion_tokens, last_cached_tokens
         FROM sessions WHERE session_id = ?`
      )
      .get(sessionId) as Record<string, unknown> | undefined;

    if (!row) {
      return {
        lastTurn: { promptTokens: 0, completionTokens: 0, cachedTokens: 0 },
        total: { promptTokens: 0, completionTokens: 0, cachedTokens: 0 },
      };
    }

    return {
      lastTurn: {
        promptTokens: Number(row.last_prompt_tokens ?? 0),
        completionTokens: Number(row.last_completion_tokens ?? 0),
        cachedTokens: Number(row.last_cached_tokens ?? 0),
      },
      total: {
        promptTokens: Number(row.total_prompt_tokens ?? 0),
        completionTokens: Number(row.total_completion_tokens ?? 0),
        cachedTokens: Number(row.total_cached_tokens ?? 0),
      },
    };
  }

  deleteSession(sessionId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM sessions WHERE session_id = ?')
      .run(sessionId);
    return Number(result.changes) > 0;
  }
}
