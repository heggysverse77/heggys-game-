import { getSocket } from '../../socket/socket.client';
import type { HubPlayer } from '../shared/western';

export type MapTeam = 'A' | 'B';
export type MapOwner = MapTeam | 'neutral' | 'dynamite';

export interface MapBoardCard {
  word: string;
  revealed: boolean;
  revealedBy: MapTeam | null;
  owner: MapOwner | null;
  gold: number | null;
}

export interface MapClue {
  team: MapTeam;
  scoutId: string;
  word: string;
  count: number;
  guessesLeft: number;
}

export interface MapTurnLog {
  team: MapTeam;
  word: string | null;
  count: number;
  opened: number[];
}

export interface MapResult {
  round: number;
  winner: MapTeam;
  reason: 'GOLD' | 'DYNAMITE';
  gold: Record<MapTeam, number>;
  points: Record<string, number>;
}

export interface MapStatePayload {
  gameId: string;
  gameType: 'map';
  hostUserId: string;
  phase: 'CLUE' | 'GUESS' | 'MAP_END' | 'FINISHED';
  round: number;
  totalRounds: number;
  teams: Record<string, MapTeam>;
  scouts: Record<MapTeam, string>;
  turn: MapTeam;
  clue: MapClue | null;
  log: MapTurnLog[];
  gold: Record<MapTeam, number>;
  totalGold: Record<MapTeam, number>;
  goldTarget: number;
  marks: Record<string, number>;
  board: MapBoardCard[];
  secondsLeft: number;
  players: HubPlayer[];
  history: MapResult[];
}

export interface MapPrivatePayload {
  gameId: string;
  team: MapTeam;
  isScout: boolean;
  key: { owner: MapOwner; gold: number }[] | null;
}

export const TEAM_INFO: Record<MapTeam, { name: string; color: string; soft: string; suit: string }> = {
  A: { name: 'الشريف', color: '#0F766E', soft: '#CCFBF1', suit: '♠' },
  B: { name: 'العصابة', color: '#B91C1C', soft: '#FEE2E2', suit: '♥' },
};

const on = <T,>(event: string, cb: (p: T) => void) => {
  const socket = getSocket();
  socket.on(event, cb);
  return () => {
    socket.off(event, cb);
  };
};

export const onMapState = (cb: (p: MapStatePayload) => void) => on('MAP:STATE', cb);
export const onMapPrivate = (cb: (p: MapPrivatePayload) => void) => on('MAP:PRIVATE', cb);

export const emitMapGetState = (gameId: string) => getSocket().emit('MAP:GET_STATE', { gameId });
export const emitMapClue = (gameId: string, word: string, count: number) => getSocket().emit('MAP:CLUE', { gameId, word, count });
export const emitMapMark = (gameId: string, index: number) => getSocket().emit('MAP:MARK', { gameId, index });
export const emitMapOpen = (gameId: string, index: number) => getSocket().emit('MAP:OPEN', { gameId, index });
export const emitMapEndTurn = (gameId: string) => getSocket().emit('MAP:END_TURN', { gameId });
export const emitMapNext = (gameId: string) => getSocket().emit('MAP:NEXT', { gameId });
