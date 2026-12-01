import type { Server } from 'socket.io';
import type { PoolClient } from 'pg';
import { pool } from '../../config/db.js';
import { getGamePlayersWithAvatars } from '../games/game.service.js';
import { getGameBots } from '../games/bot.service.js';

/**
 * Helpers shared by Games Hub plugins (state in games.state, row locks, players, timers).
 */

export interface LockedGame<S> {
  id: string;
  host_user_id: string;
  status: string;
  game_type: string;
  total_rounds: number;
  answering_timer_sec: number;
  matching_timer_sec: number;
  state: S | Record<string, never>;
}

/** Runs `fn` inside a transaction holding a row lock on the game. */
export const withGameLock = async <S, T>(
  gameId: string,
  fn: (client: PoolClient, game: LockedGame<S>) => Promise<T>
): Promise<T> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query('SELECT * FROM games WHERE id = $1 FOR UPDATE;', [gameId]);
    if (res.rows.length === 0) throw new Error('GAME_NOT_FOUND');
    const result = await fn(client, res.rows[0]);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
};

/** Saves a plugin's state and mirrors its round number into games.current_round_number. */
export const saveGameState = (client: PoolClient, gameId: string, state: { round: number }) =>
  client.query('UPDATE games SET state = $2::jsonb, current_round_number = $3 WHERE id = $1;', [
    gameId,
    JSON.stringify(state),
    state.round,
  ]);

export const addPlayerScore = (client: PoolClient, gamePlayerId: string, points: number) =>
  client.query('UPDATE game_players SET total_score = total_score + $2 WHERE id = $1;', [gamePlayerId, points]);

export interface HubPlayer {
  id: string;
  userId: string;
  nickname: string;
  avatarId: string;
  isBot: boolean;
  isHost: boolean;
  totalScore: number;
}

/** Players who take part: connected humans + bots. */
export const getActivePlayers = async (gameId: string): Promise<HubPlayer[]> => {
  // Bots are identified by their account (see bot.service), not by game_players.is_bot
  const [players, bots] = await Promise.all([getGamePlayersWithAvatars(gameId), getGameBots(gameId)]);
  const botIds = new Set(bots.map((b: { gamePlayerId: string }) => b.gamePlayerId));
  return players.map((p) => ({
    id: p.id as string,
    userId: p.user_id as string,
    nickname: p.nickname as string,
    avatarId: p.avatar_id as string,
    isBot: !!p.is_bot || botIds.has(p.id),
    isHost: !!p.is_host,
    totalScore: Number(p.total_score) || 0,
  }));
};

export const getPlayerIdForUser = async (gameId: string, userId: string): Promise<string | null> => {
  const res = await pool.query('SELECT id FROM game_players WHERE game_id = $1 AND user_id = $2;', [
    gameId,
    userId,
  ]);
  return res.rows[0]?.id ?? null;
};

export const roomChannel = (gameId: string) => `game_${gameId}`;

/**
 * One phase timer + a set of bot timers per game.
 */
export class GameTimers {
  private phase = new Map<string, NodeJS.Timeout>();
  private bots = new Map<string, NodeJS.Timeout[]>();

  has(gameId: string) {
    return this.phase.has(gameId);
  }

  /** Runs `fn` when `deadline` (epoch ms) passes, replacing any previous phase timer. */
  schedulePhase(gameId: string, deadline: number, fn: () => Promise<void>) {
    const existing = this.phase.get(gameId);
    if (existing) clearTimeout(existing);
    const delay = Math.max(0, deadline - Date.now()) + 300;
    this.phase.set(
      gameId,
      setTimeout(() => {
        this.phase.delete(gameId);
        fn().catch((err) => console.error(`[hub] phase timer failed for game ${gameId}:`, err));
      }, delay)
    );
  }

  addBotTimer(gameId: string, delayMs: number, fn: () => Promise<unknown>) {
    const t = setTimeout(() => {
      fn().catch(() => {});
    }, delayMs);
    this.bots.set(gameId, [...(this.bots.get(gameId) ?? []), t]);
  }

  clearBots(gameId: string) {
    for (const t of this.bots.get(gameId) ?? []) clearTimeout(t);
    this.bots.delete(gameId);
  }

  clear(gameId: string) {
    const t = this.phase.get(gameId);
    if (t) clearTimeout(t);
    this.phase.delete(gameId);
    this.clearBots(gameId);
  }
}

/** Standard socket error reply for hub games. */
export const makeSocketErrorReply =
  (socket: { emit: (ev: string, payload: unknown) => void }, messages: Record<string, string>, tag: string) =>
  (err: any) => {
    const code = String(err?.message ?? '');
    if (!messages[code]) console.error(`[${tag}] socket error:`, err);
    socket.emit('GAME:ERROR', { code, message: messages[code] ?? 'حصل خطأ، جرّب تاني' });
  };

export const COMMON_ERROR_MESSAGES: Record<string, string> = {
  NOT_HOST: 'المضيف بس هو اللي يقدر يعمل كده',
  NOT_A_PLAYER: 'إنت مش لاعب في الغرفة دي',
  GAME_NOT_FOUND: 'الغرفة مش موجودة',
};

/** Starts the room: validates host/status/player count, flips to IN_PROGRESS and resets scores. */
export const assertCanStartAndReset = async (
  client: PoolClient,
  game: { id: string; host_user_id: string; status: string },
  hostUserId: string,
  playerCount: number,
  minPlayers: number
) => {
  if (game.host_user_id !== hostUserId) throw new Error('NOT_HOST');
  if (game.status !== 'LOBBY') throw new Error('GAME_ALREADY_STARTED');
  if (playerCount < minPlayers) throw new Error(`INSUFFICIENT_PLAYERS:${minPlayers}`);
  await client.query("UPDATE games SET status = 'IN_PROGRESS', finished_at = NULL WHERE id = $1;", [game.id]);
  await client.query('UPDATE game_players SET total_score = 0 WHERE game_id = $1;', [game.id]);
};

export const finishGame = (client: PoolClient, gameId: string) =>
  client.query("UPDATE games SET status = 'FINISHED', finished_at = CURRENT_TIMESTAMP WHERE id = $1;", [gameId]);

export const emitGameStarted = (io: Server, gameId: string, gameType: string) =>
  io.to(roomChannel(gameId)).emit('GAME:STARTED', { gameId, status: 'IN_PROGRESS', gameType });
