import { useCallback, useEffect, useRef, useState } from 'react';
import { DuelEngine } from './engine/DuelEngine';
import type { HudSnapshot } from './engine/types';
import { CrtOverlay } from './ui/CrtOverlay';

const INITIAL_HUD: HudSnapshot = {
  screen: 'title',
  pointerLocked: false,
  roundNumber: 1,
  playerScore: 0,
  botScore: 0,
  roundOutcome: null,
  gamepadConnected: false,
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<DuelEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const el = canvasMountRef.current;
    if (!el) return;
    const engine = new DuelEngine(el, (snap) => {
      setHud(snap);
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStartMatch = useCallback(() => {
    engineRef.current?.startNewMatch();
  }, []);

  const handleNextRound = useCallback(() => {
    engineRef.current?.startNextRound();
  }, []);

  const handleReturnTitle = useCallback(() => {
    engineRef.current?.returnToTitle();
  }, []);

  const handleToggleMute = useCallback(() => {
    if (!engineRef.current) return;
    setMuted(engineRef.current.toggleMute());
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#07090b]">
      {/* Dedicated isolated WebGL canvas container — during fighting, swords & hands ONLY */}
      <div ref={canvasMountRef} className="h-full w-full" />
      <CrtOverlay
        hud={hud}
        muted={muted}
        onStartMatch={handleStartMatch}
        onNextRound={handleNextRound}
        onReturnTitle={handleReturnTitle}
        onToggleMute={handleToggleMute}
      />
    </main>
  );
}
