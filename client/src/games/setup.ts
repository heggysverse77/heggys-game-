import type { GameTypeId } from './catalog';

/**
 * Per-game room setup: how to play, and which settings the game actually uses.
 * Lengths map to the server's `totalRounds`; each game turns that into its own unit
 * (questions, mines, wills, maps...). Keep the labels in sync with the server formulas.
 */

export interface LengthOption {
  rounds: number;
  label: string;
  hint: string;
}

export interface TimerOption {
  value: number;
  label: string;
  hint: string;
}

export interface GameSetup {
  /** short genre tag on the card */
  tag: string;
  howTo: string[];
  length?: { title: string; options: LengthOption[]; fallback: number };
  /** uses answering_timer_sec */
  answerTimer?: { title: string; options: TimerOption[]; fallback: number };
  /** classic only: matching timer + dares */
  matchingTimer?: boolean;
  dares?: boolean;
}

const TIMER_30_60: TimerOption[] = [
  { value: 20, label: '20 ثانية', hint: 'سريع' },
  { value: 30, label: '30 ثانية', hint: 'مثالي' },
  { value: 45, label: '45 ثانية', hint: 'مريح' },
  { value: 60, label: '60 ثانية', hint: 'طويل' },
];

export const GAME_SETUP: Record<GameTypeId, GameSetup> = {
  heggy_classic: {
    tag: 'تخمين',
    howTo: ['كل واحد يجاوب على السؤال في السر', 'خمّنوا كل إجابة بتاعة مين', 'الأخير ياخد حكم من الأول'],
    length: {
      title: 'عدد الجولات',
      fallback: 5,
      options: [
        { rounds: 3, label: '3 جولات', hint: 'سريعة' },
        { rounds: 5, label: '5 جولات', hint: 'القياسية' },
        { rounds: 7, label: '7 جولات', hint: 'تحدي' },
        { rounds: 10, label: '10 جولات', hint: 'ماراثون' },
      ],
    },
    answerTimer: {
      title: 'وقت كتابة الإجابة',
      fallback: 30,
      options: [
        { value: 15, label: '15 ثانية', hint: 'سريع' },
        { value: 30, label: '30 ثانية', hint: 'مثالي' },
        { value: 45, label: '45 ثانية', hint: 'مريح' },
        { value: 60, label: '60 ثانية', hint: 'طويل' },
      ],
    },
    matchingTimer: true,
    dares: true,
  },
  lighter: {
    tag: 'قعدة',
    howTo: ['الولاعة بتبدأ مع المضيف', 'كل سؤال، اللي معاه الولاعة يديها لحد من القعدة', 'في الآخر Wrap بمين خد الولاعة أكتر'],
    length: {
      title: 'طول القعدة',
      fallback: 2,
      options: [
        { rounds: 1, label: 'لفّة واحدة', hint: 'سؤال لكل واحد' },
        { rounds: 2, label: 'لفّتين', hint: 'القياسية' },
        { rounds: 3, label: '3 لفّات', hint: 'قعدة طويلة' },
      ],
    },
    answerTimer: { title: 'وقت كل سؤال', fallback: 30, options: TIMER_30_60 },
  },
  fake_answer: {
    tag: 'كدب',
    howTo: ['سؤال غريب ليه إجابة حقيقية', 'كل واحد يكتب إجابة كدابة مقنعة', 'لاقي الحقيقة وخد نقط على كل واحد صدّق كدبتك'],
    length: {
      title: 'عدد الأسئلة',
      fallback: 5,
      options: [
        { rounds: 3, label: '3 أسئلة', hint: 'سريعة' },
        { rounds: 5, label: '5 أسئلة', hint: 'القياسية' },
        { rounds: 7, label: '7 أسئلة', hint: 'طويلة' },
      ],
    },
    answerTimer: { title: 'وقت كتابة الكدبة', fallback: 45, options: TIMER_30_60.filter((t) => t.value >= 30) },
  },
  draw_guess: {
    tag: 'رسم',
    howTo: ['واحد يختار كلمة ويرسمها', 'الباقي يخمّنوا بأسرع وقت', 'الأسرع ياخد نقط أكتر، والرسّام كمان'],
    length: {
      title: 'كل واحد يرسم كام مرة',
      fallback: 1,
      options: [
        { rounds: 1, label: 'مرة', hint: 'لفّة واحدة' },
        { rounds: 2, label: 'مرتين', hint: 'القياسية' },
        { rounds: 3, label: '3 مرات', hint: 'طويلة' },
      ],
    },
    answerTimer: {
      title: 'وقت الرسم',
      fallback: 40,
      options: [
        { value: 30, label: '60 ثانية', hint: 'سريع' },
        { value: 40, label: '80 ثانية', hint: 'مثالي' },
        { value: 60, label: '120 ثانية', hint: 'مريح' },
      ],
    },
  },
  trivia: {
    tag: 'معلومات',
    howTo: ['كل جولة حد يختار الفئة', 'جاوب صح وبسرعة', 'الأسرع ياخد نقط أكتر'],
    length: {
      title: 'عدد الأسئلة',
      fallback: 5,
      options: [
        { rounds: 3, label: '6 أسئلة', hint: 'سريعة' },
        { rounds: 5, label: '10 أسئلة', hint: 'القياسية' },
        { rounds: 8, label: '16 سؤال', hint: 'طويلة' },
      ],
    },
    answerTimer: {
      title: 'وقت كل سؤال',
      fallback: 20,
      options: [
        { value: 15, label: '15 ثانية', hint: 'نار' },
        { value: 20, label: '20 ثانية', hint: 'مثالي' },
        { value: 30, label: '30 ثانية', hint: 'مريح' },
      ],
    },
  },
  vault: {
    tag: 'خداع',
    howTo: [
      'الزعيم يختار فريق السرقة والكل يوافق أو يرفض',
      'الفريق يحط كروت في السر ولازم المجموع يقع في رقم الخزنة',
      'كل واحد معاه قدرة سرية، والواشي بيبوّظ. اكشفوه قبل 3 إنذارات',
    ],
  },
  duel: {
    tag: 'بلف',
    howTo: ['اتنين في مواجهة: اسحب / استنى / اعمل نفسك', 'كل واحد يعلن حركته، وممكن يكدب', 'الباقي يراهن بالفيشات على مين هيكسب'],
    length: {
      title: 'عدد المواجهات',
      fallback: 5,
      options: [
        { rounds: 3, label: 'قصيرة', hint: 'كل واحد مرة' },
        { rounds: 6, label: 'عادية', hint: 'القياسية' },
        { rounds: 10, label: 'طويلة', hint: 'لحد 10 مواجهات' },
      ],
    },
  },
  gold: {
    tag: 'مزاد',
    howTo: ['كل واحد معاه تلميحة عن قيمة المنجم، وواحدة مضروبة', 'اعمل إشارة: غني ولا فقير؟', 'زايد في السر، واللي يكسب يا يكسب يا يتخرب'],
    length: {
      title: 'عدد المناجم',
      fallback: 5,
      options: [
        { rounds: 3, label: '3 مناجم', hint: 'سريعة' },
        { rounds: 5, label: '5 مناجم', hint: 'القياسية' },
        { rounds: 8, label: '8 مناجم', hint: 'طويلة' },
      ],
    },
  },
  will: {
    tag: 'استنتاج',
    howTo: ['واحد منكم الوريث في السر', 'الكل يقرا تلميحة صح، والوريث يقرا كدبة', 'صوّتوا: مين الوريث؟'],
    length: {
      title: 'عدد الوصايا',
      fallback: 5,
      options: [
        { rounds: 3, label: 'وصيتين', hint: 'سريعة' },
        { rounds: 5, label: '3 وصايا', hint: 'القياسية' },
        { rounds: 7, label: '4 وصايا', hint: 'طويلة' },
      ],
    },
  },
  map: {
    tag: 'فرق',
    howTo: ['فريقين، ودليل كل فريق عارف الدهب فين', 'الدليل يدي كلمة ورقم، والفريق يحفر', 'أول فريق يوصل 9 دهب يكسب... وأوعى الديناميت'],
    length: {
      title: 'عدد الخرايط',
      fallback: 4,
      options: [
        { rounds: 2, label: 'خريطة', hint: 'سريعة' },
        { rounds: 4, label: 'خريطتين', hint: 'القياسية' },
        { rounds: 6, label: '3 خرايط', hint: 'طويلة' },
      ],
    },
  },
};

export const ROOM_SIZES = [4, 6, 8, 10];
