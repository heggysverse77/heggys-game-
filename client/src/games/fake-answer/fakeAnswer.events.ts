import { getSocket } from '../../socket/socket.client';
import type { HubPlayer } from '../shared/western';

export interface FakeAnswerOptionView {
  id: string;
  text: string;
}

export interface FakeAnswerOptionRevealed extends FakeAnswerOptionView {
  kind: 'truth' | 'lie' | 'house';
  authorId?: string;
}

export interface FakeAnswerResult {
  truthOptionId: string;
  options: FakeAnswerOptionRevealed[];
  choices: Record<string, string>;
  truthFinders: string[];
  pickedBy: Record<string, string[]>;
  points: Record<string, number>;
}

export interface FakeAnswerStatePayload {
  gameId: string;
  gameType: 'fake_answer';
  hostUserId: string;
  phase: 'WRITING' | 'CHOOSING' | 'RESULTS' | 'FINISHED';
  round: number;
  totalRounds: number;
  question: string;
  maxLieLength: number;
  secondsLeft: number;
  players: HubPlayer[];
  wrotePlayerIds: string[];
  chosePlayerIds: string[];
  options?: FakeAnswerOptionView[];
  result?: FakeAnswerResult;
  answer?: string;
  /** only in the personal reply to GET_STATE */
  myPlayerId?: string | null;
  myLie?: string | null;
  myChoice?: string | null;
}

export function emitFakeAnswerGetState(gameId: string): void {
  getSocket().emit('FAKE_ANSWER:GET_STATE', { gameId });
}

export function emitFakeAnswerSubmitLie(gameId: string, text: string): void {
  getSocket().emit('FAKE_ANSWER:SUBMIT_LIE', { gameId, text });
}

export function emitFakeAnswerChoose(gameId: string, optionId: string): void {
  getSocket().emit('FAKE_ANSWER:CHOOSE', { gameId, optionId });
}

export function emitFakeAnswerNext(gameId: string): void {
  getSocket().emit('FAKE_ANSWER:NEXT', { gameId });
}

export function onFakeAnswerState(cb: (payload: FakeAnswerStatePayload) => void): () => void {
  const socket = getSocket();
  socket.on('FAKE_ANSWER:STATE', cb);
  return () => socket.off('FAKE_ANSWER:STATE', cb);
}

export function onFakeAnswerLieAccepted(cb: (payload: { text: string }) => void): () => void {
  const socket = getSocket();
  socket.on('FAKE_ANSWER:LIE_ACCEPTED', cb);
  return () => socket.off('FAKE_ANSWER:LIE_ACCEPTED', cb);
}
