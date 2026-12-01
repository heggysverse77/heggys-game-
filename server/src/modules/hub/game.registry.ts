import type { Server } from 'socket.io';
import type { AuthenticatedSocket } from '../../sockets/lobby.handler.js';

/**
 * Games Hub registry.
 *
 * Every game type in the hub is described by a GameDefinition. Rooms (games table), players,
 * lobby, bots and auth are shared; each game plugs in its own start logic and socket events.
 * The original "اعرف صاحبك" game is the first plugin ('heggy_classic').
 */

export const GAME_TYPE_IDS = [
  'heggy_classic',
  'lighter',
  'fake_answer',
  'draw_guess',
  'trivia',
  'vault',
  'duel',
  'gold',
  'will',
  'map',
] as const;

export type GameTypeId = (typeof GAME_TYPE_IDS)[number];

export const DEFAULT_GAME_TYPE: GameTypeId = 'heggy_classic';

export interface GameCatalogEntry {
  id: GameTypeId;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  minPlayers: number;
  maxPlayers: number;
  /** false = shown in the hub as "coming soon" and cannot be created yet */
  available: boolean;
}

export interface GameStartContext {
  io: Server;
  gameId: string;
  hostUserId: string;
  hostUsername?: string;
}

export interface GameDefinition extends GameCatalogEntry {
  /**
   * Starts a game session in a room that is in LOBBY state.
   * Must validate host + player count, move the room to IN_PROGRESS and broadcast the first state.
   */
  start?: (ctx: GameStartContext) => Promise<void>;
  /** Registers this game's own socket events for a connected socket. */
  registerSocketHandlers?: (io: Server, socket: AuthenticatedSocket) => void;
}

const registry = new Map<GameTypeId, GameDefinition>();

export const registerGame = (definition: GameDefinition) => {
  registry.set(definition.id, definition);
};

export const getGameDefinition = (id: string | null | undefined): GameDefinition | undefined =>
  registry.get((id || DEFAULT_GAME_TYPE) as GameTypeId);

export const isGameTypeAvailable = (id: string): boolean => !!registry.get(id as GameTypeId)?.available;

/** Public catalog shown in the hub (no functions). */
export const getGameCatalog = (): GameCatalogEntry[] =>
  GAME_TYPE_IDS.map((id) => registry.get(id))
    .filter((d): d is GameDefinition => !!d)
    .map(({ id, nameAr, nameEn, descriptionAr, minPlayers, maxPlayers, available }) => ({
      id,
      nameAr,
      nameEn,
      descriptionAr,
      minPlayers,
      maxPlayers,
      available,
    }));

export const getAllGameDefinitions = (): GameDefinition[] => [...registry.values()];

/**
 * If the room's game type has its own `start`, runs it and returns true.
 * Returns false for game types that use the classic flow (heggy_classic).
 */
export const startPluginGameIfAny = async (
  gameType: string | null | undefined,
  ctx: GameStartContext
): Promise<boolean> => {
  const definition = getGameDefinition(gameType);
  if (!definition?.start) return false;
  await definition.start(ctx);
  return true;
};
