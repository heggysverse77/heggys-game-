import { z } from 'zod';
import { GAME_TYPE_IDS, DEFAULT_GAME_TYPE } from '../hub/index.js';

const roomSettingsSchema = z.object({
  totalRounds: z.number().min(1).max(10).default(5),
  maxPlayers: z.number().min(3).max(10).default(8),
  answeringTimerSec: z.number().min(15).max(120).default(30),
  matchingTimerSec: z.number().min(15).max(120).default(45),
  dareEnabled: z.boolean().default(true),
});

export const createGameSchema = roomSettingsSchema.extend({
  gameType: z.enum(GAME_TYPE_IDS).default(DEFAULT_GAME_TYPE),
});

export type CreateGameInput = z.infer<typeof createGameSchema>;

// The game type is chosen at creation and can't be changed from the settings modal.
export const updateGameSchema = roomSettingsSchema.partial();
export type UpdateGameInput = z.infer<typeof updateGameSchema>;
