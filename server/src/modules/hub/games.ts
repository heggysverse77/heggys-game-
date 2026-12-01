import { registerGame } from './game.registry.js';
import { lighterGame } from './games/lighter/lighter.game.js';
import { fakeAnswerGame } from './games/fake-answer/fake-answer.game.js';
import { drawGuessGame } from './games/draw-guess/draw-guess.game.js';
import { triviaGame } from './games/trivia/trivia.game.js';
import { vaultGame } from './games/vault/vault.game.js';
import { duelGame } from './games/duel/duel.game.js';
import { goldGame } from './games/gold/gold.game.js';
import { willGame } from './games/will/will.game.js';
import { mapGame } from './games/map/map.game.js';

/**
 * Registers every game in the hub. Import this module once at startup.
 *
 * 'heggy_classic' keeps its existing socket handlers (sockets/round.handler.ts); it has no
 * `start` here, so LOBBY:START_GAME falls through to the classic flow.
 * New games implement `start` + `registerSocketHandlers` in modules/hub/games/<id>/.
 */

registerGame({
  id: 'heggy_classic',
  nameAr: 'اعرف صاحبك وعلّم عليه',
  nameEn: 'Know Your Friend',
  descriptionAr: 'جاوب على السؤال سرّاً، وخمّن كل إجابة بتاعة مين من أصحابك',
  minPlayers: 3,
  maxPlayers: 10,
  available: true,
});

registerGame(lighterGame);

registerGame(fakeAnswerGame);

registerGame(drawGuessGame);

registerGame(triviaGame);

registerGame(vaultGame);

registerGame(duelGame);

registerGame(goldGame);

registerGame(willGame);

registerGame(mapGame);
