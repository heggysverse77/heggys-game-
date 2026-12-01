import { getSocket } from '../../socket/socket.client';
import type { HubPlayer } from '../shared/western';

export type DuelMove = 'draw' | 'wait' | 'feint';

export interface DuelBet {
  on: string;
  amount: number;
}

export interface DuelResult {
  round: number;
  duelistIds: [string, string];
  moves: Record<string, DuelMove>;
  claims: Record<string, DuelMove | null>;
  winnerId: string | null;
  bluffWin: boolean;
  bets: Record<string, DuelBet>;
  deltas: Record<string, number>;
}

export interface DuelStatePayload {
  gameId: string;
  gameType: 'duel';
  hostUserId: string;
  phase: 'PREP' | 'STANDOFF' | 'SHOWDOWN' | 'FINISHED';
  round: number;
  totalRounds: number;
  duelistIds: [string, string];
  preparedIds: string[];
  claims: Record<string, DuelMove | null>;
  readyIds: string[];
  bets: Record<string, DuelBet | 'skip'>;
  chips: Record<string, number>;
  betOptions: number[];
  secondsLeft: number;
  players: HubPlayer[];
  history: DuelResult[];
}

export interface DuelPrivatePayload {
  gameId: string;
  round: number;
  myMove: DuelMove | null;
}

const on = <T,>(event: string, cb: (p: T) => void) => {
  const socket = getSocket();
  socket.on(event, cb);
  return () => {
    socket.off(event, cb);
  };
};

export const onDuelState = (cb: (p: DuelStatePayload) => void) => on('DUEL:STATE', cb);
export const onDuelPrivate = (cb: (p: DuelPrivatePayload) => void) => on('DUEL:PRIVATE', cb);

export const emitDuelGetState = (gameId: string) => getSocket().emit('DUEL:GET_STATE', { gameId });
export const emitDuelPrepare = (gameId: string, move: DuelMove, claim: DuelMove | null) => getSocket().emit('DUEL:PREPARE', { gameId, move, claim });
export const emitDuelChange = (gameId: string, move: DuelMove) => getSocket().emit('DUEL:CHANGE', { gameId, move });
export const emitDuelLock = (gameId: string) => getSocket().emit('DUEL:LOCK', { gameId });
export const emitDuelBet = (gameId: string, onId: string, amount: number) => getSocket().emit('DUEL:BET', { gameId, on: onId, amount });
export const emitDuelSkipBet = (gameId: string) => getSocket().emit('DUEL:SKIP_BET', { gameId });
export const emitDuelNext = (gameId: string) => getSocket().emit('DUEL:NEXT', { gameId });
