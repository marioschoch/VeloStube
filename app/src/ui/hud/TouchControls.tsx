import type { ReactNode } from 'react';
import { useRide } from '@/store/ride';
import type { ControlAction } from '@/store/settingsModel';
import { pressAction, releaseAction } from '@/ride/input';
import { useT, type MessageKey } from '@/ui/i18n';

/** A ride button that works like a key: acts on touch down and repeats while held (gears, watts). */
export function ActionButton({
  action,
  children,
  className = '',
}: {
  action: ControlAction;
  children: ReactNode;
  className?: string;
}) {
  const t = useT();
  return (
    <button
      type="button"
      className={`action-btn ${className}`}
      aria-label={t(`action.${action}` as MessageKey)}
      data-testid={`touch-${action}`}
      onPointerDown={(e) => {
        if (e.button === 0) pressAction(action);
      }}
      onPointerUp={() => releaseAction(action)}
      onPointerCancel={() => releaseAction(action)}
      onPointerLeave={() => releaseAction(action)}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        // Screen readers and the Enter key only send a click.
        if (e.detail === 0) {
          pressAction(action);
          releaseAction(action);
        }
      }}
    >
      {children}
    </button>
  );
}

/** Everything the keyboard can do, for phones and tablets (shown on touch screens only). */
export function TouchControls() {
  const t = useT();
  const erg = useRide((s) => s.view?.effectiveMode === 'erg');
  const workout = useRide((s) => !!s.view?.workout);
  return (
    <div className="touch-controls" data-testid="touch-controls">
      {erg && (
        <>
          <ActionButton action="ergDown">−5 W</ActionButton>
          <ActionButton action="ergUp">+5 W</ActionButton>
        </>
      )}
      {workout && <ActionButton action="skip">{t('ride.touch.skip')}</ActionButton>}
      <ActionButton action="lap">{t('action.lap')}</ActionButton>
      <ActionButton action="camera">{t('action.camera')}</ActionButton>
      <ActionButton action="pause">{t('action.pause')}</ActionButton>
    </div>
  );
}
