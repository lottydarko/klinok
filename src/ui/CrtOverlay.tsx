import React from 'react';
import type { HudSnapshot } from '../engine/types';

interface CrtOverlayProps {
  hud: HudSnapshot;
  muted: boolean;
  onStartMatch: () => void;
  onNextRound: () => void;
  onReturnTitle: () => void;
  onToggleMute: () => void;
}

/**
 * All-Russian Soviet CRT Menu Overlay.
 * STRICT AMENDMENT 2 LAW (#7):
 * During `hud.screen === 'fighting'`, renders NOTHING (`null`) — zero HUD, zero timing bar,
 * zero prompts, zero callouts, zero health bars. Swords, hands, steel, blood, and hall ONLY.
 */
export const CrtOverlay: React.FC<CrtOverlayProps> = ({
  hud,
  muted,
  onStartMatch,
  onNextRound,
  onReturnTitle,
  onToggleMute,
}) => {
  // ZERO IN-FIGHT HUD — SWORDS AND HANDS ONLY!
  if (hud.screen === 'fighting') {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
      {/* CRT scanlines & dark curved phosphor edge vignette (menus only) */}
      <div className="crt-scanlines pointer-events-none fixed inset-0 opacity-75" />
      <div className="crt-vignette crt-frame-border pointer-events-none fixed inset-0" />

      {/* ==================== TITLE SCREEN (RUSSIAN ONLY) ==================== */}
      {hud.screen === 'title' && (
        <div className="pointer-events-auto fixed inset-0 flex flex-col justify-between p-8 md:p-12 bg-[#06090c]/58">
          <div className="flex items-center justify-between text-xs tracking-[0.18em] text-[#8eb89b]">
            <span className="crt-phosphor">ЗАЛ №4 · ДУЭЛЬНЫЙ ТЕРМИНАЛ</span>
            <button
              type="button"
              onClick={onToggleMute}
              className="border border-[#7fb08f]/40 bg-[#0a1014]/90 px-3 py-1.5 text-xs tracking-[0.14em] text-[#cbe8d4] hover:border-[#9ee6b4] hover:bg-[#111c21] whitespace-nowrap"
            >
              {muted ? 'ЗВУК: ВЫКЛ' : 'ЗВУК: ВКЛ'}
            </button>
          </div>

          <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
            <p className="mb-3 text-xs tracking-[0.3em] text-[#8eb89b]">
              ОДИН ЗАЛ · ДВОЕ · ДО ТРЁХ ПОБЕД
            </p>
            <h1 className="font-display-ru crt-phosphor text-6xl md:text-8xl font-bold tracking-[0.12em] text-[#dcf7e4]">
              КЛИНОК
            </h1>
            <p className="mt-4 max-w-lg text-sm leading-relaxed text-[#a8c4b2]">
              Симулятор дуэли насмерть на клинках и пистолетах ПМ. Встречай удар ударом в
              едином ритме, лови его сбой или спад — перехватывай темп и бей насмерть рубящим
              или колющим. В бою нет интерфейса: только сталь и руки.
            </p>

            <button
              type="button"
              onClick={onStartMatch}
              className="mt-8 border border-[#9ee6b4] bg-[#0e1c15]/95 px-10 py-3.5 text-sm font-semibold tracking-[0.22em] text-[#e4ffec] crt-phosphor transition-colors hover:bg-[#183324] whitespace-nowrap"
            >
              НАЧАТЬ ПОЕДИНОК
            </button>
          </div>

          <div className="mx-auto grid w-full max-w-4xl grid-cols-2 gap-x-8 gap-y-2 border-t border-[#7fb08f]/25 pt-5 text-[11px] leading-relaxed text-[#92b39d] md:grid-cols-4">
            <div>
              <div className="text-[#cdebd6]">УДАР / ОТБИВ ПУЛИ</div>
              <div>ЛКМ / RT · клинок в ритме рубит и пули</div>
            </div>
            <div>
              <div className="text-[#cdebd6]">ПИСТОЛЕТ ПМ (УДЕРЖ.)</div>
              <div>ПКМ / LT / C · выхватить ПМ · ЛКМ огонь</div>
            </div>
            <div>
              <div className="text-[#cdebd6]">КОЛЮЩИЙ · УКЛОН</div>
              <div>СКМ / E / RB укол · ПРОБЕЛ / A уклон</div>
            </div>
            <div>
              <div className="text-[#cdebd6]">ЗАХВАТ · НОГА · МЕНЮ</div>
              <div>F / LB · G удар ногой · R · ESC меню</div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== BETWEEN-ROUNDS GATE & MATCH END ==================== */}
      {(hud.screen === 'round_end' || hud.screen === 'match_end') && hud.roundOutcome && (
        <div className="pointer-events-auto fixed inset-0 flex items-center justify-center bg-[#05080a]/74 p-6">
          <div className="w-full max-w-lg border border-[#88ba98]/45 bg-[#080d10]/96 p-8 text-center">
            <div className="text-[11px] tracking-[0.24em] text-[#8eb89b]">
              {hud.screen === 'match_end'
                ? 'ПОЕДИНОК ОКОНЧЕН'
                : `РАУНД ${hud.roundOutcome.roundNumber} ЗАВЕРШЁН`}
            </div>

            <h2
              className={`font-display-ru mt-3 text-3xl md:text-4xl font-bold tracking-[0.1em] ${
                hud.roundOutcome.winner === 'player'
                  ? 'crt-phosphor text-[#dcf7e4]'
                  : 'crt-phosphor-red text-[#fca5a5]'
              }`}
            >
              {hud.screen === 'match_end'
                ? hud.roundOutcome.winner === 'player'
                  ? 'ВЫ ПОБЕДИЛИ В ДУЭЛИ'
                  : 'ДУЭЛЬ ПРОИГРАНА'
                : hud.roundOutcome.headlineRu}
            </h2>

            {/* Tiny English subtitle directly under round result — the ONLY permitted English exception */}
            <p className="mt-1.5 text-[11px] tracking-[0.06em] text-[#7c9986]">
              {hud.roundOutcome.subtitleEn}
            </p>

            <div className="mt-6 flex items-center justify-center gap-8 border-y border-[#7fb08f]/20 py-4 text-sm tabular-nums">
              <div>
                <div className="text-[10px] tracking-[0.18em] text-[#8eb89b]">ИГРОК</div>
                <div className="mt-1 text-3xl font-bold text-[#e4ffec] crt-phosphor">
                  {hud.roundOutcome.playerScore}
                </div>
              </div>
              <div className="text-xl text-[#5a7664]">:</div>
              <div>
                <div className="text-[10px] tracking-[0.18em] text-[#c78c8c]">ПРОТИВНИК</div>
                <div className="mt-1 text-3xl font-bold text-[#fca5a5] crt-phosphor-red">
                  {hud.roundOutcome.botScore}
                </div>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-center gap-6 text-[11px] tracking-[0.18em] text-[#8eb89b] tabular-nums">
              <span>
                КАСАНИЙ СТАЛИ:{' '}
                <strong className="text-[#dcf7e4]">{hud.roundOutcome.longestRally}</strong>
              </span>
              <span>
                ПЕРЕХВАТОВ:{' '}
                <strong className="text-[#dcf7e4]">{hud.roundOutcome.snatchesLanded}</strong>
              </span>
            </div>

            <div className="mt-7 flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={onNextRound}
                className="border border-[#9ee6b4] bg-[#0e1f17] px-7 py-2.5 text-xs font-semibold tracking-[0.2em] text-[#e4ffec] crt-phosphor hover:bg-[#193828] whitespace-nowrap"
              >
                ЕЩЁ РАЗ
              </button>
              <button
                type="button"
                onClick={onReturnTitle}
                className="border border-[#7fb08f]/35 bg-[#0b1014] px-7 py-2.5 text-xs font-semibold tracking-[0.2em] text-[#a6c2b0] hover:border-[#9ee6b4] hover:text-[#dcf7e4] whitespace-nowrap"
              >
                ВЫЙТИ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
