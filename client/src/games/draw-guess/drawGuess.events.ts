import { getSocket } from '../../socket/socket.client';
import type { HubPlayer } from '../shared/western';

export interface StrokeSegment {
  strokeId: string;
  color: string;
  size: number;
  /** normalized [x, y] in 0..1 */
  points: [number, number][];
}

export interface DrawRoundResult {
  word: string;
  drawerId: string;
  correct: Record<string, { at: number; points: number }>;
  drawerPoints: number;
}

export interface DrawStatePayload {
  gameId: string;
  gameType: 'draw_guess';
  hostUserId: string;
  phase: 'PICKING' | 'DRAWING' | 'RESULTS' | 'FINISHED';
  round: number;
  totalRounds: number;
  drawerId: string;
  secondsLeft: number;
  players: HubPlayer[];
  correctPlayerIds: string[];
  maxGuessLength: number;
  /** letters per word of the secret word while drawing, e.g. [3, 3] */
  mask: number[] | null;
  result?: DrawRoundResult;
  /** only in the personal reply to GET_STATE */
  myPlayerId?: string | null;
  strokes?: StrokeSegment[];
}

export interface DrawSecretPayload {
  round: number;
  choices?: string[];
  word?: string;
}

export interface DrawFeedItem {
  playerId: string;
  nickname: string;
  text: string | null;
  correct: boolean;
}

const on = <T,>(event: string, cb: (p: T) => void) => {
  const socket = getSocket();
  socket.on(event, cb);
  return () => {
    socket.off(event, cb);
  };
};

export const onDrawState = (cb: (p: DrawStatePayload) => void) => on('DRAW:STATE', cb);
export const onDrawSecret = (cb: (p: DrawSecretPayload) => void) => on('DRAW:SECRET', cb);
export const onDrawStroke = (cb: (p: { round: number; segment: StrokeSegment }) => void) => on('DRAW:STROKE', cb);
export const onDrawClear = (cb: (p: { round: number }) => void) => on('DRAW:CLEAR', cb);
export const onDrawFeed = (cb: (p: DrawFeedItem) => void) => on('DRAW:FEED', cb);
export const onDrawGuessResult = (cb: (p: { verdict: 'CORRECT' | 'CLOSE' | 'WRONG' }) => void) =>
  on('DRAW:GUESS_RESULT', cb);

export const emitDrawGetState = (gameId: string) => getSocket().emit('DRAW:GET_STATE', { gameId });
export const emitDrawPickWord = (gameId: string, choice: number) => getSocket().emit('DRAW:PICK_WORD', { gameId, choice });
export const emitDrawStroke = (gameId: string, segment: StrokeSegment) => getSocket().emit('DRAW:STROKE', { gameId, segment });
export const emitDrawClear = (gameId: string) => getSocket().emit('DRAW:CLEAR', { gameId });
export const emitDrawGuess = (gameId: string, text: string) => getSocket().emit('DRAW:GUESS', { gameId, text });
export const emitDrawNext = (gameId: string) => getSocket().emit('DRAW:NEXT', { gameId });
