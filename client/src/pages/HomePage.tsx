import { useEffect, useMemo, useState } from 'react';
import { KeyRound, LogIn, Play, Users } from 'lucide-react';
import GameLayout from '../components/layout/GameLayout';
import GameHeader from '../components/layout/GameHeader';
import Avatar from '../components/ui/Avatar';
import Button from '../components/Button/Button';
import Card from '../components/Card/Card';
import Input from '../components/Input/Input';
import UserProfileModal from '../components/profile/UserProfileModal';
import RoomSettingsModal from '../components/game/RoomSettingsModal';
import ComicLogo from '../components/ui/ComicLogo';
import { GAME_CATALOG, getCatalogEntry, type GameCatalogEntry, type GameTypeId } from '../games/catalog';
import { GAME_SETUP } from '../games/setup';
import { AVATAR_LIST } from '../utils/avatar.utils';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../components/ui/Toast';
import type { CreateGameOptions } from '../services/game.service';

interface HomePageProps {
  onEnterLobby: (opts: CreateGameOptions) => void;
  onJoinRoom: () => void;
  onPreviewDuel?: () => void;
}

const INK = '#1C1917';

/** Filter chips: game families on the landing page. */
const FAMILIES: { id: string; label: string; games: GameTypeId[] | null }[] = [
  { id: 'all', label: 'كل الألعاب', games: null },
  { id: 'bluff', label: 'خداع وبلف', games: ['vault', 'duel', 'gold', 'will', 'fake_answer'] },
  { id: 'party', label: 'قعدة وضحك', games: ['heggy_classic', 'lighter'] },
  { id: 'quick', label: 'سرعة ومعلومات', games: ['trivia', 'draw_guess'] },
  { id: 'teams', label: 'فرق', games: ['map'] },
];

/** One game on the landing page: a big playing card. */
function GameCard({ game, onPlay }: { game: GameCatalogEntry; onPlay: () => void }) {
  const setup = GAME_SETUP[game.id];
  return (
    <button
      type="button"
      onClick={onPlay}
      disabled={!game.available}
      aria-label={`${game.nameAr}: ابدأ غرفة`}
      className="group relative overflow-hidden text-right transition-transform duration-150 hover:-translate-y-1 active:translate-y-0 disabled:opacity-50"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: '18px 18px 16px',
        background: 'linear-gradient(180deg, #FFFDF8 0%, #FFF3DC 100%)',
        border: `2.5px solid ${INK}`,
        borderRadius: 20,
        boxShadow: `5px 5px 0px ${INK}`,
        cursor: 'pointer',
        fontFamily: 'inherit',
        color: INK,
        minHeight: 210,
      }}
    >
      <div className="pointer-events-none absolute inset-2 rounded-2xl border border-[#1C1917]/20 border-dashed" />
      {/* corner indices */}
      <div className="pointer-events-none absolute top-3 left-3.5 flex flex-col items-center leading-none">
        <span className="font-mono font-black text-base">{game.card.rank}</span>
        <span className="text-base" style={{ color: game.card.suitColor }}>
          {game.card.suit}
        </span>
      </div>
      {/* big faded suit */}
      <span
        aria-hidden
        className="pointer-events-none absolute -bottom-6 left-10 text-[120px] leading-none opacity-[0.07] transition-transform duration-300 group-hover:scale-110"
        style={{ color: game.card.suitColor }}
      >
        {game.card.suit}
      </span>

      <span
        className="self-start z-10"
        style={{ fontSize: 11, fontWeight: 900, padding: '2px 10px', borderRadius: 9999, background: INK, color: '#FDE68A' }}
      >
        {setup.tag}
      </span>
      <div className="z-10" style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingInlineEnd: 28 }}>
        <span style={{ fontSize: 21, fontWeight: 900, lineHeight: 1.25 }}>{game.nameAr}</span>
        <span style={{ fontSize: 12, fontWeight: 800, color: '#92400E' }}>{game.nameEn}</span>
      </div>
      <p className="z-10" style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: '#3D180A', fontWeight: 700, flex: 1 }}>
        {game.descriptionAr}
      </p>
      <div className="z-10" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 900, color: '#78350F' }}>
          <Users style={{ width: 14, height: 14 }} />
          {game.minPlayers}-10 لاعبين
        </span>
        <span
          className="transition-colors group-hover:bg-[#F59E0B]"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 13,
            fontWeight: 900,
            padding: '6px 14px',
            borderRadius: 12,
            border: `2px solid ${INK}`,
            background: '#FFA646',
            boxShadow: `2px 2px 0px ${INK}`,
          }}
        >
          <Play style={{ width: 14, height: 14 }} /> العب
        </span>
      </div>
    </button>
  );
}

export default function HomePage({ onEnterLobby, onJoinRoom, onPreviewDuel }: HomePageProps) {
  const { user, loginAsGuest, loginWithCredentials, isLoading, isAuthenticated, logout } = useAuth();
  const { showToast } = useToast();

  const [family, setFamily] = useState('all');
  const [selectedGame, setSelectedGame] = useState<GameTypeId | null>(null);
  const [username, setUsername] = useState('');
  const [avatarId, setAvatarId] = useState(AVATAR_LIST[0]?.id ?? 'avatar_1');
  const [nameError, setNameError] = useState('');
  const [pendingRoom, setPendingRoom] = useState<CreateGameOptions | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginErrors, setLoginErrors] = useState<Record<string, string>>({});

  const games = useMemo(() => {
    const f = FAMILIES.find((x) => x.id === family);
    return f?.games ? GAME_CATALOG.filter((g) => f.games!.includes(g.id)) : GAME_CATALOG;
  }, [family]);

  // A guest who just signed in from the room setup goes straight to the room once the session is ready
  useEffect(() => {
    if (isAuthenticated && pendingRoom) {
      onEnterLobby(pendingRoom);
      setPendingRoom(null);
    }
  }, [isAuthenticated, pendingRoom, onEnterLobby]);

  const handleCreate = async (opts: CreateGameOptions) => {
    if (isAuthenticated) {
      setSelectedGame(null);
      onEnterLobby(opts);
      return;
    }
    const name = username.trim();
    if (name.length < 2 || name.length > 20) {
      setNameError(name.length < 2 ? 'الاسم لازم يكون حرفين على الأقل' : 'الاسم ميزيدش عن 20 حرف');
      return;
    }
    try {
      await loginAsGuest(name, avatarId);
      setSelectedGame(null);
      setPendingRoom(opts);
    } catch {
      showToast({ message: 'حصل خطأ، جرّب تاني', type: 'error' });
    }
  };

  const handleLogin = async () => {
    const e: Record<string, string> = {};
    if (!email.trim()) e.email = 'البريد الإلكتروني مطلوب';
    if (!password) e.password = 'كلمة المرور مطلوبة';
    setLoginErrors(e);
    if (Object.keys(e).length) return;
    try {
      await loginWithCredentials(email.trim(), password);
      showToast({ message: 'أهلاً بعودتك!', type: 'success' });
      setShowLogin(false);
    } catch {
      showToast({ message: 'البريد أو كلمة المرور غير صحيحة', type: 'error' });
    }
  };

  const guestSlot = !isAuthenticated && (
    <div className="hv-settings-group" dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <span style={{ fontSize: 16, fontWeight: 900, color: '#1A1A1A' }}>إنت مين؟</span>
      <Input
        label="اسمك على الترابيزة"
        placeholder="اكتب اسمك..."
        value={username}
        onChange={(e) => {
          setUsername(e.target.value);
          setNameError('');
        }}
        maxLength={20}
        error={nameError}
      />
      <div>
        <p className="hv-label" style={{ marginBottom: 10 }}>اختار شارتك</p>
        <div role="radiogroup" aria-label="الشارة" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(52px, 1fr))', gap: 8 }}>
          {AVATAR_LIST.map((item) => {
            const selected = avatarId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={item.name}
                title={item.name}
                onClick={() => setAvatarId(item.id)}
                style={{
                  padding: 4,
                  borderRadius: 12,
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'center',
                  background: selected ? '#FDE68A' : 'transparent',
                  border: selected ? `2px solid ${INK}` : '2px solid transparent',
                  boxShadow: selected ? `2px 2px 0px ${INK}` : 'none',
                  transition: 'all 0.15s ease',
                }}
              >
                <Avatar avatarId={item.id} size="sm" ring="none" />
              </button>
            );
          })}
        </div>
      </div>
      <button type="button" onClick={() => setShowLogin(true)} style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0, fontSize: 13, fontWeight: 800, color: '#0F766E', cursor: 'pointer', textDecoration: 'underline' }}>
        عندك حساب؟ سجّل دخول بدل كده
      </button>
    </div>
  );

  return (
    <GameLayout>
      <GameHeader
        title="Game Saloon"
        onOpenProfile={isAuthenticated ? () => setProfileModalOpen(true) : undefined}
        onLogout={isAuthenticated ? logout : undefined}
      />

      <main className="hv-container" dir="rtl" style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
        {/* ── HERO ── */}
        <section className="hv-hero" style={{ paddingBlock: '16px 20px', gap: 12 }}>
          <ComicLogo size="hero" animate />
          <p style={{ margin: 0, maxWidth: 520, fontSize: 'clamp(14px, 3.6vw, 17px)', fontWeight: 800, color: '#FFF6E5', textShadow: '0 2px 8px rgba(0,0,0,0.6)', lineHeight: 1.6 }}>
            {isAuthenticated && user ? `أهلاً ${user.username}! ` : ''}اختار لعبة، ابعت الكود لأصحابك، والعبوا على نفس الترابيزة
          </p>
          <Button variant="secondary" size="md" icon={<KeyRound style={{ width: 16, height: 16 }} />} onClick={onJoinRoom}>
            معاك كود غرفة؟ ادخل
          </Button>
        </section>

        {/* ── GAMES ── */}
        <section id="games" style={{ paddingBottom: 48, scrollMarginTop: 80 }}>
          <div
            style={{
              background: 'rgba(28,25,23,0.72)',
              border: '2px solid #F59E0B',
              borderRadius: 24,
              padding: 'clamp(14px, 3vw, 24px)',
              display: 'flex',
              flexDirection: 'column',
              gap: 18,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: 'clamp(22px, 4vw, 28px)', fontWeight: 900, color: '#FFF6E5' }}>الألعاب</h2>
              <span style={{ fontSize: 13, fontWeight: 800, color: '#FDE68A' }}>{GAME_CATALOG.length} ألعاب • اختار واحدة وافتح غرفة</span>
            </div>
            <div role="tablist" aria-label="نوع اللعبة" style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
              {FAMILIES.map((f) => {
                const active = family === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFamily(f.id)}
                    style={{
                      flexShrink: 0,
                      padding: '7px 14px',
                      borderRadius: 9999,
                      fontSize: 13,
                      fontWeight: 900,
                      cursor: 'pointer',
                      border: `2px solid ${active ? INK : '#FDE68A'}`,
                      background: active ? '#FDE68A' : 'transparent',
                      color: active ? INK : '#FDE68A',
                      boxShadow: active ? `2px 2px 0px ${INK}` : 'none',
                    }}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))', gap: 18 }}>
              {games.map((g) => (
                <GameCard key={g.id} game={g} onPlay={() => setSelectedGame(g.id)} />
              ))}
            </div>
          </div>
        </section>

        {/* ── JOIN + ACCOUNT ── */}
        <section style={{ paddingBottom: 48 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 18 }}>
            <Card variant="glow-teal" onClick={onJoinRoom}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ width: 52, height: 52, flexShrink: 0, borderRadius: 9999, background: 'linear-gradient(135deg,#33A9AC,#23787B)', border: '2px solid #1A1A1A', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '2.5px 2.5px 0px #1A1A1A' }}>
                  <KeyRound style={{ width: 24, height: 24, color: '#fff' }} />
                </div>
                <div>
                  <h3 className="hv-card-title" style={{ margin: 0 }}>صاحبك فتح غرفة؟</h3>
                  <p className="hv-card-subtitle" style={{ margin: '4px 0 0' }}>اكتب الكود وادخل على طول</p>
                </div>
              </div>
            </Card>
            {!isAuthenticated && (
              <Card>
                {!showLogin ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <div style={{ width: 52, height: 52, flexShrink: 0, borderRadius: 9999, background: 'linear-gradient(135deg,#FFA646,#F86041)', border: '2px solid #1A1A1A', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '2.5px 2.5px 0px #1A1A1A' }}>
                      <LogIn style={{ width: 24, height: 24, color: '#fff' }} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <h3 className="hv-card-title" style={{ margin: 0 }}>عندك حساب؟</h3>
                      <p className="hv-card-subtitle" style={{ margin: '4px 0 0' }}>
                        من غير حساب تقدر تلعب كضيف.{' '}
                        <button type="button" onClick={() => setShowLogin(true)} style={{ background: 'none', border: 'none', padding: 0, fontWeight: 900, color: '#0F766E', cursor: 'pointer', textDecoration: 'underline', fontSize: 'inherit' }}>
                          سجّل دخول
                        </button>
                      </p>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <Input label="البريد الإلكتروني" type="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} error={loginErrors.email} dir="ltr" style={{ textAlign: 'left' }} />
                    <Input
                      label="كلمة المرور"
                      type="password"
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      error={loginErrors.password}
                      onKeyDown={(e) => e.key === 'Enter' && handleLogin()}
                      dir="ltr"
                      style={{ textAlign: 'left' }}
                    />
                    <Button variant="secondary" fullWidth loading={isLoading} icon={<LogIn style={{ width: 16, height: 16 }} />} onClick={handleLogin}>
                      تسجيل الدخول
                    </Button>
                  </div>
                )}
              </Card>
            )}
          </div>
        </section>

        {/* ── HOW IT WORKS ── */}
        <section style={{ paddingBottom: 64 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: 14 }}>
            {[
              { n: '1', t: 'اختار لعبة', d: 'كل لعبة ليها إعداداتها، وبتشوف قواعدها قبل ما تبدأ' },
              { n: '2', t: 'ابعت الكود', d: 'أصحابك يدخلوا بالكود من موبايلاتهم' },
              { n: '3', t: 'العبوا على الترابيزة', d: 'وبعد كل جولة ترتيب بكروت الآس والشايب والبنت' },
            ].map((s) => (
              <div key={s.n} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: 16, borderRadius: 18, background: '#FFF8EB', border: `2px solid ${INK}`, boxShadow: `3px 3px 0px ${INK}` }}>
                <span style={{ width: 34, height: 34, flexShrink: 0, borderRadius: 9999, border: `2px solid ${INK}`, background: '#FDE68A', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontFamily: 'monospace' }}>
                  {s.n}
                </span>
                <div>
                  <div style={{ fontWeight: 900, fontSize: 16 }}>{s.t}</div>
                  <div style={{ fontWeight: 700, fontSize: 13, color: '#57534E', marginTop: 2 }}>{s.d}</div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {onPreviewDuel && (
          <div style={{ display: 'flex', justifyContent: 'center', paddingBottom: 32 }}>
            <button
              type="button"
              onClick={onPreviewDuel}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#1C1917] text-[#FDE047] text-xs font-display font-black border-2 border-[#F59E0B] cursor-pointer"
            >
              تجربة حركة سرقة الصدارة والمبارزة
            </button>
          </div>
        )}
      </main>

      <UserProfileModal isOpen={profileModalOpen} onClose={() => setProfileModalOpen(false)} onLogout={logout} />
      <RoomSettingsModal
        isOpen={!!selectedGame}
        onClose={() => setSelectedGame(null)}
        onSave={handleCreate}
        gameType={selectedGame}
        showIntro
        topSlot={guestSlot || undefined}
        title={selectedGame ? getCatalogEntry(selectedGame).nameAr : undefined}
        submitLabel={isAuthenticated ? 'افتح الغرفة' : 'ادخل وافتح الغرفة'}
        isLoading={isLoading}
      />
    </GameLayout>
  );
}
