/**
 * Games Hub catalog (client side).
 * Mirrors server/src/modules/hub/games.ts — keep ids and minimum players in sync.
 */

export type GameTypeId = 'heggy_classic' | 'lighter' | 'fake_answer' | 'draw_guess' | 'trivia' | 'vault' | 'duel' | 'gold' | 'will' | 'map';

export const DEFAULT_GAME_TYPE: GameTypeId = 'heggy_classic';

export interface GameCatalogEntry {
  id: GameTypeId;
  /** playing card that represents the game (A♠, K♦, ...) */
  card: { rank: string; suit: string; suitColor: string };
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  players: string;
  /** Minimum players (humans + bots) needed to start; must match the server game definition */
  minPlayers: number;
  available: boolean;
}

const RED = '#DC2626';
const BLACK = '#1C1917';

export const GAME_CATALOG: GameCatalogEntry[] = [
  {
    id: 'heggy_classic',
    card: { rank: 'A', suit: '♠', suitColor: BLACK },
    nameAr: 'اعرف صاحبك وعلّم عليه',
    nameEn: 'Know Your Friend',
    descriptionAr: 'جاوب على السؤال سرّاً، وخمّن كل إجابة بتاعة مين من أصحابك',
    players: '2-10',
    minPlayers: 2,
    available: true,
  },
  {
    id: 'lighter',
    card: { rank: 'K', suit: '♦', suitColor: RED },
    nameAr: 'ادي الولاعة',
    nameEn: 'Pass the Lighter',
    descriptionAr: 'الولاعة بتبدأ مع الهوست، وكل سؤال بتروح لشخص من القعدة، وفي الآخر Wrap بكل اللي حصل',
    players: '3-10',
    minPlayers: 3,
    available: true,
  },
  {
    id: 'fake_answer',
    card: { rank: 'Q', suit: '♥', suitColor: RED },
    nameAr: 'اكدب صح',
    nameEn: 'Fake Answer',
    descriptionAr: 'اكتب إجابة كدابة مقنعة، ولاقي الحقيقة وسط كدب أصحابك',
    players: '3-10',
    minPlayers: 3,
    available: true,
  },
  {
    id: 'draw_guess',
    card: { rank: 'J', suit: '♣', suitColor: BLACK },
    nameAr: 'ارسم وخمّن',
    nameEn: 'Draw & Guess',
    descriptionAr: 'واحد يرسم كلمة والباقي يخمّنوا بأسرع وقت',
    players: '3-10',
    minPlayers: 3,
    available: true,
  },
  {
    id: 'trivia',
    card: { rank: '10', suit: '♠', suitColor: BLACK },
    nameAr: 'تحدي المعلومات',
    nameEn: 'Trivia',
    descriptionAr: 'كورة وأنمي وفن وثقافة عامة وجغرافيا، الأسرع والأصح يكسب',
    players: '2-10',
    minPlayers: 2,
    available: true,
  },
  {
    id: 'vault',
    card: { rank: '9', suit: '♦', suitColor: RED },
    nameAr: 'عصابة السطو الكبير',
    nameEn: 'The Big Heist',
    descriptionAr: 'زعيم بيختار فريق السرقة كل ليلة والكل بيوافق أو يرفض. كل واحد معاه قدرة سرية، وفي واشي (أو اتنين) متخفيين بيبوّظوا الخطة',
    players: '4-10',
    minPlayers: 4,
    available: true,
  },
  {
    id: 'duel',
    card: { rank: '8', suit: '♣', suitColor: BLACK },
    nameAr: 'المواجهة',
    nameEn: 'High Noon',
    descriptionAr: 'اتنين في مواجهة وكل واحد يقول هيعمل إيه، ممكن يكون بيكدب. والباقي يراهنوا بالفيشات على مين هيكسب',
    players: '3-10',
    minPlayers: 3,
    available: true,
  },
  {
    id: 'gold',
    card: { rank: '7', suit: '♥', suitColor: RED },
    nameAr: 'حمى الدهب',
    nameEn: 'Gold Rush',
    descriptionAr: 'كل واحد معاه تلميحة عن قيمة المنجم، وواحدة منهم مضروبة. زايدوا في السر واللي يكسب يا يكسب دهب يا يتخرب',
    players: '3-10',
    minPlayers: 3,
    available: true,
  },
  {
    id: 'will',
    card: { rank: '6', suit: '♠', suitColor: BLACK },
    nameAr: 'الوصية',
    nameEn: "The Rancher's Will",
    descriptionAr: 'صاحب المزرعة مات وساب وصية لواحد منكم في السر. كل واحد معاه تلميحة صح، إلا الوريث بيقرا تلميحة كدب. اكشفوه',
    players: '4-10',
    minPlayers: 4,
    available: true,
  },
  {
    id: 'map',
    card: { rank: '10', suit: '♥', suitColor: RED },
    nameAr: 'خريطة الكنز',
    nameEn: 'Treasure Map',
    descriptionAr: 'فريقين على خريطة كلمات، ودليل كل فريق عارف الدهب فين. يدي كلمة ورقم، والفريق يحفر. أوعى الديناميت',
    players: '4-10',
    minPlayers: 4,
    available: true,
  },
];

export const getCatalogEntry = (id?: string | null): GameCatalogEntry =>
  GAME_CATALOG.find((g) => g.id === id) ?? GAME_CATALOG[0];
