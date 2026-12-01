import { getSocket } from '../../socket/socket.client';
import type { HubPlayer } from '../shared/western';

export type GoldSignal = 'rich' | 'poor' | 'unsure';

export type GoldHint =
  | { kind: 'above'; n: number }
  | { kind: 'below'; n: number }
  | { kind: 'between'; lo: number; hi: number }
  | { kind: 'ends'; digit: 0 | 5 };

export interface GoldResult {
  round: number;
  value: number;
  bids: Record<string, number>;
  winnerId: string | null;
  price: number;
  profit: number;
  fakeHolderId: string;
  hints: Record<string, GoldHint>;
  signals: Record<string, GoldSignal>;
  deltas: Record<string, number>;
}

export interface GoldStatePayload {
  gameId: string;
  gameType: 'gold';
  hostUserId: string;
  phase: 'SCOUT' | 'BID' | 'REVEAL' | 'FINISHED';
  round: number;
  totalRounds: number;
  gold: Record<string, number>;
  signals: Record<string, GoldSignal>;
  biddedPlayerIds: string[];
  secondsLeft: number;
  players: HubPlayer[];
  history: GoldResult[];
}

export interface GoldPrivatePayload {
  gameId: string;
  round: number;
  hint: GoldHint | null;
  myBid: number | null;
  mySignal: GoldSignal | null;
}

/** Arabic text for a hint card. */
export const hintText = (h: GoldHint): string => {
  switch (h.kind) {
    case 'above':
      return `قيمة المنجم أكبر من ${h.n}`;
    case 'below':
      return `قيمة المنجم أقل من ${h.n}`;
    case 'between':
      return `قيمة المنجم بين ${h.lo} و ${h.hi}`;
    case 'ends':
      return `قيمة المنجم بتخلص بـ ${h.digit}`;
  }
};

export const hintHolds = (h: GoldHint, value: number): boolean =>
  h.kind === 'above' ? value > h.n : h.kind === 'below' ? value < h.n : h.kind === 'between' ? value >= h.lo && value <= h.hi : value % 10 === h.digit;

export const SIGNAL_LABELS: Record<GoldSignal, string> = { rich: 'دهب', poor: 'تراب', unsure: 'مش متأكد' };

const on = <T,>(event: string, cb: (p: T) => void) => {
  const socket = getSocket();
  socket.on(event, cb);
  return () => {
    socket.off(event, cb);
  };
};

export const onGoldState = (cb: (p: GoldStatePayload) => void) => on('GOLD:STATE', cb);
export const onGoldPrivate = (cb: (p: GoldPrivatePayload) => void) => on('GOLD:PRIVATE', cb);

export const emitGoldGetState = (gameId: string) => getSocket().emit('GOLD:GET_STATE', { gameId });
export const emitGoldSignal = (gameId: string, signal: GoldSignal) => getSocket().emit('GOLD:SIGNAL', { gameId, signal });
export const emitGoldBid = (gameId: string, amount: number) => getSocket().emit('GOLD:BID', { gameId, amount });
export const emitGoldNext = (gameId: string) => getSocket().emit('GOLD:NEXT', { gameId });
