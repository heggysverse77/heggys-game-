import { getSocket } from '../../socket/socket.client';
import type { HubPlayer } from '../shared/western';

export interface TriviaCategory {
  id: string;
  nameAr: string;
  rank: string;
  suit: string;
}

export interface TriviaStatePayload {
  gameId: string;
  gameType: 'trivia';
  hostUserId: string;
  phase: 'CATEGORY' | 'QUESTION' | 'REVEAL' | 'FINISHED';
  round: number;
  totalRounds: number;
  chooserId: string;
  categories: TriviaCategory[];
  categoryChoices: string[];
  category: string | null;
  question: string;
  options: { id: string; text: string }[];
  secondsLeft: number;
  players: HubPlayer[];
  answeredPlayerIds: string[];
  result?: {
    correctOptionId: string;
    answers: Record<string, { optionId: string; at: number }>;
    points: Record<string, number>;
  };
  /** only in the personal reply to GET_STATE */
  myPlayerId?: string | null;
  myAnswer?: string | null;
}

export const emitTriviaGetState = (gameId: string) => getSocket().emit('TRIVIA:GET_STATE', { gameId });
export const emitTriviaPickCategory = (gameId: string, category: string) =>
  getSocket().emit('TRIVIA:PICK_CATEGORY', { gameId, category });
export const emitTriviaAnswer = (gameId: string, optionId: string) => getSocket().emit('TRIVIA:ANSWER', { gameId, optionId });
export const emitTriviaNext = (gameId: string) => getSocket().emit('TRIVIA:NEXT', { gameId });

export function onTriviaState(cb: (payload: TriviaStatePayload) => void): () => void {
  const socket = getSocket();
  socket.on('TRIVIA:STATE', cb);
  return () => socket.off('TRIVIA:STATE', cb);
}
