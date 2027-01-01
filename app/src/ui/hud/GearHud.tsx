import { useRide } from '@/store/ride';
import { useSettings } from '@/store/settings';
import { getSession } from '@/ride/manager';
import { fmtNumber, useT } from '@/ui/i18n';
import { ActionButton } from './TouchControls';
import type { VirtualShifter } from '@/trainer/virtualShifting';

/** Big gear number + ratio with a small shift animation (SPEC §5.2), and the VS debug overlay (SPEC §6.3). */
export function GearHud() {
  const t = useT();
  const v = useRide((s) => s.view);
  const debug = useSettings((s) => s.settings.vsDebugOverlay);
  if (!v || v.effectiveMode !== 'vs' || !v.gear) return null;
  const vs = getSession()?.vs as VirtualShifter | null | undefined;
  return (
    <div className="gear-hud panel" data-testid="gear-hud">
      <ActionButton action="shiftDown" className="gear-btn">
        −
      </ActionButton>
      <div className="metric">
        <span className="label">{t('ride.gear')}</span>
        <span key={v.gear} className="value gear-value" data-testid="gear-value">
          {v.gear}
        </span>
        <span className="small dim" data-testid="gear-ratio">
          {fmtNumber(v.ratio, 2)}
        </span>
      </div>
      <ActionButton action="shiftUp" className="gear-btn">
        +
      </ActionButton>
      {debug && (
        <div className="mono small vs-debug" data-testid="vs-debug">
          <div>cad {Math.round(v.cadenceRpm)} rpm</div>
          {vs && (
            <div>
              g_road {fmtNumber(v.gradePct, 1)} % → g_felt {fmtNumber(vs.feltGradePct, 1)} %
            </div>
          )}
          <div>g_send {v.gSend !== undefined ? fmtNumber(v.gSend, 2) : '–'} %</div>
          <div>P {Math.round(v.powerW)} W</div>
          <div>P_req {v.pReq !== undefined ? Math.round(v.pReq) : '–'} W</div>
          {vs?.estimator && <div>m_tr ≈ {fmtNumber(vs.estimator.massKg, 1)} kg</div>}
        </div>
      )}
    </div>
  );
}
