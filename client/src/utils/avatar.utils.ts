const AVATAR_COUNT = 12;

export function avatarPath(avatarId?: string): string {
  if (!avatarId) return '/avatars/avatar_1.svg';
  if (avatarId.startsWith('/') || avatarId.startsWith('http')) return avatarId;

  // Dedicated named avatar aliases for backward compatibility
  const aliasMap: Record<string, string> = {
    avatar_heggy: '/avatars/avatar_1.svg',
    heggy: '/avatars/avatar_1.svg',
    avatar_kaldy: '/avatars/avatar_2.svg',
    kaldy: '/avatars/avatar_2.svg',
    avatar_youssef: '/avatars/avatar_3.svg',
    youssef: '/avatars/avatar_3.svg',
    avatar_farag: '/avatars/avatar_4.svg',
    farag: '/avatars/avatar_4.svg',
    avatar_morsi: '/avatars/avatar_5.svg',
    morsi: '/avatars/avatar_5.svg',
    avatar_salma: '/avatars/avatar_6.svg',
    salma: '/avatars/avatar_6.svg',
    avatar_zizo: '/avatars/avatar_7.svg',
    zizo: '/avatars/avatar_7.svg',
    avatar_nada: '/avatars/avatar_8.svg',
    nada: '/avatars/avatar_8.svg',
    avatar_boss: '/avatars/avatar_9.svg',
    boss: '/avatars/avatar_9.svg',
    avatar_derp: '/avatars/avatar_10.svg',
    derp: '/avatars/avatar_10.svg',
  };

  if (aliasMap[avatarId]) {
    return aliasMap[avatarId];
  }

  const match = avatarId.match(/\d+/);
  const num = match ? parseInt(match[0], 10) : 1;
  const clamped = Math.max(1, Math.min(AVATAR_COUNT, num));
  
  // Western badges (SVG), see AVATAR_LIST
  return `/avatars/avatar_${clamped}.svg`;
}

export interface AvatarMeta {
  id: string;
  name: string;
  category: string;
  emoji: string;
}

export const AVATAR_LIST: AvatarMeta[] = [
  { id: 'avatar_1', name: 'نجمة الشريف', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_2', name: 'حدوة الحصان', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_3', name: 'الصبارة', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_4', name: 'جمجمة الثور', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_5', name: 'ساقية المسدس', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_6', name: 'القبعة', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_7', name: 'شمس الصحرا', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_8', name: 'الآس البستوني', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_9', name: 'اللاسو', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_10', name: 'فيشة البوكر', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_11', name: 'الريشة', category: 'شارات ويسترن', emoji: '' },
  { id: 'avatar_12', name: 'قمر الجبل', category: 'شارات ويسترن', emoji: '' },
];

/** List of all available avatar IDs */
export const AVATAR_IDS = AVATAR_LIST.map((a) => a.id);

