import { getSocket } from '../../socket/socket.client';
import type { HubPlayer } from '../shared/western';

export type Clue =
  | { kind: 'notPlayer'; playerId: string }
  | { kind: 'neighbor'; playerId: string }
  | { kind: 'nameHas'; letter: string }
  | { kind: 'nameLonger'; n: number }
  | { kind: 'nameShorterEq'; n: number }
  | { kind: 'isHost'; value: boolean };

export interface SharedClue {
  by: string;
  clueRound: number;
  clue: Clue;
}

export interface WillResult {
  round: number;
  heirId: string;
  shared: SharedClue[];
  votes: Record<string, string>;
  correctVoters: string[];
  points: Record<string, number>;
}

export interface WillStatePayload {
  gameId: string;
  gameType: 'will';
  hostUserId: string;
  phase: 'CLUE' | 'VOTE' | 'RESULT' | 'FINISHED';
  round: number;
  totalRounds: number;
  clueRound: number;
  order: string[];
  hostPlayerId: string;
  shared: SharedClue[];
  sharedPlayerIds: string[];
  votedPlayerIds: string[];
  secondsLeft: number;
  players: HubPlayer[];
  history: WillResult[];
}

export interface WillPrivatePayload {
  gameId: string;
  round: number;
  clueRound: number;
  role: 'heir' | 'innocent';
  myClue: Clue | null;
  heirOptions: Clue[];
  shared: boolean;
  myVote: string | null;
}

/** Arabic text for a clue; `name` resolves player ids to nicknames. */
export const clueText = (c: Clue, name: (id: string) => string): string => {
  switch (c.kind) {
    case 'notPlayer':
      return `الوريث مش ${name(c.playerId)}`;
    case 'neighbor':
      return `الوريث قاعد جنب ${name(c.playerId)}`;
    case 'nameHas':
      return `اسم الوريث فيه حرف «${c.letter}»`;
    case 'nameLonger':
      return `اسم الوريث أطول من ${c.n} حروف`;
    case 'nameShorterEq':
      return `اسم الوريث ${c.n} حروف أو أقل`;
    case 'isHost':
      return c.value ? 'الوريث هو المضيف' : 'الوريث مش المضيف';
  }
};

const on = <T,>(event: string, cb: (p: T) => void) => {
  const socket = getSocket();
  socket.on(event, cb);
  return () => {
    socket.off(event, cb);
  };
};

export const onWillState = (cb: (p: WillStatePayload) => void) => on('WILL:STATE', cb);
export const onWillPrivate = (cb: (p: WillPrivatePayload) => void) => on('WILL:PRIVATE', cb);

export const emitWillGetState = (gameId: string) => getSocket().emit('WILL:GET_STATE', { gameId });
export const emitWillShare = (gameId: string, optionIndex?: number) => getSocket().emit('WILL:SHARE', { gameId, optionIndex });
export const emitWillVote = (gameId: string, targetId: string) => getSocket().emit('WILL:VOTE', { gameId, targetId });
export const emitWillNext = (gameId: string) => getSocket().emit('WILL:NEXT', { gameId });
