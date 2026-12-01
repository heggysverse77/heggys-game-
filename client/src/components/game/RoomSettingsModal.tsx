import { useState, useEffect, type ReactNode } from 'react';
import { SlidersHorizontal, Timer, UsersRound, Layers, Flame, Check, Play } from 'lucide-react';
import Modal from '../Modal/Modal';
import Button from '../Button/Button';
import type { CreateGameOptions } from '../../services/game.service';
import { DEFAULT_GAME_TYPE, getCatalogEntry, type GameTypeId } from '../../games/catalog';
import { GAME_SETUP, ROOM_SIZES } from '../../games/setup';

interface RoomSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (options: CreateGameOptions) => void | Promise<void>;
  initialSettings?: Partial<CreateGameOptions>;
  /** which game the room plays: only that game's settings are shown */
  gameType?: GameTypeId | string | null;
  /** show the game card + how to play on top (creating a room from the landing page) */
  showIntro?: boolean;
  /** extra content above the settings (e.g. guest name + avatar before the first room) */
  topSlot?: ReactNode;
  title?: string;
  submitLabel?: string;
  isLoading?: boolean;
  submitDisabled?: boolean;
}

const MATCHING_TIME_OPTIONS = [
  { value: 30, label: '30 ثانية', tag: 'حماسي' },
  { value: 45, label: '45 ثانية', tag: 'مثالي' },
  { value: 60, label: '60 ثانية', tag: 'مريح' },
  { value: 90, label: '90 ثانية', tag: 'عميق' },
];

const INK = '#1C1917';

export default function RoomSettingsModal({
  isOpen,
  onClose,
  onSave,
  initialSettings,
  gameType,
  showIntro = false,
  topSlot,
  title,
  submitLabel = 'إنشاء الغرفة',
  isLoading = false,
  submitDisabled = false,
}: RoomSettingsModalProps) {
  const game = getCatalogEntry(gameType ?? DEFAULT_GAME_TYPE);
  const setup = GAME_SETUP[game.id];
  const sizes = ROOM_SIZES.filter((n) => n >= game.minPlayers);

  const [dareEnabled, setDareEnabled] = useState<boolean>(true);
  const [answeringTimerSec, setAnsweringTimerSec] = useState<number>(30);
  const [matchingTimerSec, setMatchingTimerSec] = useState<number>(45);
  const [totalRounds, setTotalRounds] = useState<number>(5);
  const [maxPlayers, setMaxPlayers] = useState<number>(8);

  // Reset to the game's defaults (or the room's current values) whenever the modal opens
  useEffect(() => {
    if (!isOpen) return;
    const lengthValues = setup.length?.options.map((o) => o.rounds) ?? [];
    const timerValues = setup.answerTimer?.options.map((o) => o.value) ?? [];
    const pick = (value: number | undefined, allowed: number[], fallback: number) =>
      value !== undefined && (allowed.length === 0 || allowed.includes(value)) ? value : fallback;
    setDareEnabled(initialSettings?.dareEnabled ?? true);
    setAnsweringTimerSec(pick(initialSettings?.answeringTimerSec, timerValues, setup.answerTimer?.fallback ?? 30));
    setMatchingTimerSec(initialSettings?.matchingTimerSec ?? 45);
    setTotalRounds(pick(initialSettings?.totalRounds, lengthValues, setup.length?.fallback ?? 5));
    setMaxPlayers(pick(initialSettings?.maxPlayers, sizes, 8));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, game.id]);

  const handleSubmit = async () => {
    await onSave({ dareEnabled, answeringTimerSec, matchingTimerSec, totalRounds, maxPlayers, gameType: game.id });
  };

  const groupLabel = (icon: ReactNode, text: string) => (
    <div className="hv-settings-row">
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 16, fontWeight: 800, color: '#1A1A1A' }}>
        {icon}
        {text}
      </span>
    </div>
  );

  const optionGrid = (children: ReactNode, min = 110) => (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit,minmax(${min}px,1fr))`, gap: 10 }}>{children}</div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title ?? `إعدادات الغرفة · ${game.nameAr}`}
      subtitle={showIntro ? game.nameEn : 'إعدادات اللعبة دي بس'}
      icon={<SlidersHorizontal style={{ width: 22, height: 22 }} />}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="primary" loading={isLoading} disabled={submitDisabled} icon={<Play style={{ width: 16, height: 16 }} />} onClick={handleSubmit}>
            {isLoading ? 'لحظة...' : submitLabel}
          </Button>
        </>
      }
    >
      {showIntro && (
        <div className="hv-settings-group" dir="rtl">
          <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start' }}>
            <div
              aria-hidden
              style={{
                width: 58,
                height: 80,
                flexShrink: 0,
                borderRadius: 10,
                background: '#FFFFFF',
                border: `2.5px solid ${INK}`,
                boxShadow: `3px 3px 0px ${INK}`,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                lineHeight: 1,
              }}
            >
              <span className="font-mono font-black" style={{ fontSize: 22, color: INK }}>
                {game.card.rank}
              </span>
              <span style={{ fontSize: 26, color: game.card.suitColor }}>{game.card.suit}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: '#3D180A', lineHeight: 1.6 }}>{game.descriptionAr}</p>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 900, color: '#78350F' }}>
                <UsersRound style={{ width: 14, height: 14 }} /> من {game.minPlayers} لـ 10 لاعبين
              </span>
            </div>
          </div>
          <ol style={{ margin: '14px 0 0', paddingInlineStart: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {setup.howTo.map((step, i) => (
              <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14, fontWeight: 800, color: '#1A1A1A' }}>
                <span
                  style={{
                    width: 26,
                    height: 26,
                    flexShrink: 0,
                    borderRadius: 9999,
                    border: `2px solid ${INK}`,
                    background: '#FDE68A',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 13,
                    fontFamily: 'monospace',
                  }}
                >
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </div>
      )}

      {topSlot}

      {setup.dares && (
        <div className="hv-settings-group">
          <div className="hv-settings-row">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              <span
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 10,
                  background: dareEnabled ? 'linear-gradient(135deg,#FFA646,#F86041)' : '#E0E0E0',
                  border: '2px solid #1A1A1A',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: dareEnabled ? '#fff' : '#666',
                  boxShadow: '2px 2px 0px #1A1A1A',
                }}
              >
                <Flame style={{ width: 20, height: 20 }} />
              </span>
              <span>
                <span style={{ display: 'block', fontSize: 16, fontWeight: 800, color: '#1A1A1A' }}>نظام التحديات والأحكام</span>
                <span style={{ display: 'block', fontSize: 13, color: '#555555', fontWeight: 600 }}>
                  {dareEnabled ? 'الفائز يختار حكماً طريفاً للمركز الأخير' : 'لعب ودي بدون عقوبات'}
                </span>
              </span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={dareEnabled}
              aria-label="نظام التحديات"
              onClick={() => setDareEnabled(!dareEnabled)}
              style={{
                width: 56,
                height: 32,
                borderRadius: 9999,
                cursor: 'pointer',
                border: '2px solid #1A1A1A',
                background: dareEnabled ? '#FFA646' : '#E0E0E0',
                position: 'relative',
                transition: 'background 0.2s',
                boxShadow: '2px 2px 0px #1A1A1A',
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  top: 2,
                  width: 24,
                  height: 24,
                  borderRadius: 9999,
                  background: '#fff',
                  border: '1.5px solid #1A1A1A',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  insetInlineStart: dareEnabled ? 26 : 2,
                  transition: 'inset-inline-start 0.2s',
                }}
              >
                {dareEnabled && <Check style={{ width: 14, height: 14, color: '#FFA646' }} />}
              </span>
            </button>
          </div>
        </div>
      )}

      {setup.length && (
        <div className="hv-settings-group">
          {groupLabel(<Layers style={{ width: 18, height: 18, color: '#FFA646' }} />, setup.length.title)}
          {optionGrid(
            setup.length.options.map((o) => (
              <button
                key={o.rounds}
                type="button"
                aria-pressed={totalRounds === o.rounds}
                onClick={() => setTotalRounds(o.rounds)}
                className={`hv-option ${totalRounds === o.rounds ? 'hv-option-selected-orange' : ''}`}
              >
                <span style={{ fontWeight: 700, fontSize: 15 }}>{o.label}</span>
                <span style={{ fontSize: 12, opacity: 0.8 }}>{o.hint}</span>
              </button>
            ))
          )}
        </div>
      )}

      {setup.answerTimer && (
        <div className="hv-settings-group">
          {groupLabel(<Timer style={{ width: 18, height: 18, color: '#33A9AC' }} />, setup.answerTimer.title)}
          {optionGrid(
            setup.answerTimer.options.map((o) => (
              <button
                key={o.value}
                type="button"
                aria-pressed={answeringTimerSec === o.value}
                onClick={() => setAnsweringTimerSec(o.value)}
                className={`hv-option ${answeringTimerSec === o.value ? 'hv-option-selected-teal' : ''}`}
              >
                <span style={{ fontWeight: 700, fontSize: 15 }}>{o.label}</span>
                <span style={{ fontSize: 12, opacity: 0.8 }}>{o.hint}</span>
              </button>
            ))
          )}
        </div>
      )}

      {setup.matchingTimer && (
        <div className="hv-settings-group">
          {groupLabel(<Timer style={{ width: 18, height: 18, color: '#33A9AC' }} />, 'وقت التخمين وتوصيل الإجابات')}
          {optionGrid(
            MATCHING_TIME_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={matchingTimerSec === opt.value}
                onClick={() => setMatchingTimerSec(opt.value)}
                className={`hv-option ${matchingTimerSec === opt.value ? 'hv-option-selected-teal' : ''}`}
              >
                <span style={{ fontWeight: 700, fontSize: 15 }}>{opt.label}</span>
                <span style={{ fontSize: 12, opacity: 0.8 }}>{opt.tag}</span>
              </button>
            ))
          )}
        </div>
      )}

      <div className="hv-settings-group">
        {groupLabel(<UsersRound style={{ width: 18, height: 18, color: '#33A9AC' }} />, 'سعة الغرفة')}
        {optionGrid(
          sizes.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={maxPlayers === n}
              onClick={() => setMaxPlayers(n)}
              className={`hv-option ${maxPlayers === n ? 'hv-option-selected-orange' : ''}`}
            >
              <span style={{ fontWeight: 700, fontSize: 14 }}>{n} لاعبين</span>
            </button>
          )),
          90
        )}
      </div>
    </Modal>
  );
}
