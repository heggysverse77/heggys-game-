import { getSocket } from '../../socket/socket.client';
import type { HubPlayer } from '../shared/western';

export interface LighterPassView {
  turn: number;
  fromId: string;
  toId: string;
  promptIndex: number;
  prompt: string;
  random: boolean;
}

export interface LighterWrap {
  receivedCounts: Record<string, number>;
  topReceiverIds: string[];
  closestPair: { aId: string; bId: string; count: number } | null;
  neverReceivedIds: string[];
}

export interface LighterStatePayload {
  gameId: string;
  gameType: 'lighter';
  hostUserId: string;
  phase: 'HOLDING' | 'PASSED' | 'FINISHED';
  turn: number;
  totalTurns: number;
  holderId: string;
  prompt: string;
  secondsLeft: number;
  players: HubPlayer[];
  lastPass: LighterPassView | null;
  history: LighterPassView[];
  wrap?: LighterWrap;
}

export function emitLighterGetState(gameId: string): void {
  getSocket().emit('LIGHTER:GET_STATE', { gameId });
}

export function emitLighterPass(gameId: string, toPlayerId: string): void {
  getSocket().emit('LIGHTER:PASS', { gameId, toPlayerId });
}

export function emitLighterSkip(gameId: string): void {
  getSocket().emit('LIGHTER:SKIP', { gameId });
}

export function onLighterState(cb: (payload: LighterStatePayload) => void): () => void {
  const socket = getSocket();
  socket.on('LIGHTER:STATE', cb);
  return () => socket.off('LIGHTER:STATE', cb);
}
