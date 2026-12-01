import { getSocket } from '../../socket/socket.client';
import type { HubPlayer } from '../shared/western';

export interface VaultCard {
  id: string;
  value: number;
  suit: '♠' | '♥' | '♦' | '♣';
}

export type VaultRole = 'expert' | 'forger' | 'guard' | 'member' | 'snitch';

export interface VaultProposal {
  bossId: string;
  crew: string[];
  approvals: Record<string, boolean>;
  approved: boolean;
}

export interface VaultNightResult {
  night: number;
  target: { min: number; max: number };
  bossId: string | null;
  crew: string[];
  proposals: VaultProposal[];
  autoFail: boolean;
  playedValues: number[];
  total: number;
  success: boolean;
  votes: Record<string, string>;
  protectedId: string | null;
  accusedId: string | null;
  accusedWasSnitch: boolean | null;
  points: Record<string, number>;
}

export interface VaultStatePayload {
  gameId: string;
  gameType: 'vault';
  hostUserId: string;
  phase: 'PROPOSE' | 'APPROVE' | 'HEIST' | 'REVEAL' | 'VOTE' | 'NIGHT_END' | 'FINISHED';
  round: number;
  totalRounds: number;
  playerIds: string[];
  bossId: string;
  crew: string[];
  crewSize: number;
  rejections: number;
  proposals: VaultProposal[];
  target: { min: number; max: number };
  successes: number;
  alarms: number;
  jailed: string[];
  snitchCount: number;
  roleCounts: Partial<Record<VaultRole, number>>;
  secondsLeft: number;
  players: HubPlayer[];
  approvedPlayerIds: string[];
  playedPlayerIds: string[];
  votedPlayerIds: string[];
  history: VaultNightResult[];
  reveal?: { playedValues: number[]; total: number; success: boolean };
  winner?: 'gang' | 'snitch' | null;
  winReason?: string | null;
  snitchIds?: string[];
  roles?: Record<string, VaultRole>;
}

export interface VaultPrivatePayload {
  gameId: string;
  role: VaultRole;
  partners: string[];
  hand: VaultCard[];
  myPlay: { cardId: string; forged: boolean } | null;
  myApproval: boolean | null;
  myVote: string | null;
  abilityUsed: boolean;
  peek: { targetId: string; value: number; forged: boolean } | null;
  protectedId: string | null;
}

export const ROLE_INFO: Record<VaultRole, { name: string; ability: string }> = {
  expert: { name: 'الخبير', ability: 'مرة واحدة في اللعبة: بعد السرقة تشوف الكارت اللي لعبه واحد من الفريق' },
  forger: { name: 'المزوّر', ability: 'مرة واحدة في اللعبة: تقلب كارتك وانت بتلعبه (الرقم يبقى 10 ناقص قيمته)' },
  guard: { name: 'الحارس', ability: 'مرة واحدة في اللعبة: وقت الاتهام تحمي لاعب، والأصوات عليه متتحسبش' },
  member: { name: 'فرد عصابة', ability: 'معندكش قدرة، بس صوتك وكروتك هما اللي بيحسموا' },
  snitch: { name: 'الواشي', ability: 'بوّظ السرقات من غير ما يكشفوك. تقدر تدّعي إنك أي دور' },
};

const on = <T,>(event: string, cb: (p: T) => void) => {
  const socket = getSocket();
  socket.on(event, cb);
  return () => {
    socket.off(event, cb);
  };
};

export const onVaultState = (cb: (p: VaultStatePayload) => void) => on('VAULT:STATE', cb);
export const onVaultPrivate = (cb: (p: VaultPrivatePayload) => void) => on('VAULT:PRIVATE', cb);

export const emitVaultGetState = (gameId: string) => getSocket().emit('VAULT:GET_STATE', { gameId });
export const emitVaultPropose = (gameId: string, crew: string[]) => getSocket().emit('VAULT:PROPOSE', { gameId, crew });
export const emitVaultApprove = (gameId: string, yes: boolean) => getSocket().emit('VAULT:APPROVE', { gameId, yes });
export const emitVaultPlay = (gameId: string, cardId: string, forged = false) => getSocket().emit('VAULT:PLAY', { gameId, cardId, forged });
export const emitVaultPeek = (gameId: string, targetId: string) => getSocket().emit('VAULT:PEEK', { gameId, targetId });
export const emitVaultGuard = (gameId: string, targetId: string) => getSocket().emit('VAULT:GUARD', { gameId, targetId });
export const emitVaultVote = (gameId: string, targetId: string) => getSocket().emit('VAULT:VOTE', { gameId, targetId });
export const emitVaultNext = (gameId: string) => getSocket().emit('VAULT:NEXT', { gameId });
