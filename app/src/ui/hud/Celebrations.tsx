import { useEffect } from 'react';
import { useRide } from '@/store/ride';
import { getSettings } from '@/store/settings';
import { useCelebrations } from '@/store/celebrations';
import { getSession } from '@/ride/manager';
import { fmtNumber, useT } from '@/ui/i18n';
import { SummitFlag } from '@/ui/components/SummitFlag';
import { BellIcon } from '@/ui/components/Icons';

/** Only climbs with at least this much gain earn a summit flag (no flag for every bump). */
const MIN_SUMMIT_GAIN_M = 30;
/** Larger jumps in course distance are a resume/lap wrap, not riding over the top. */
const MAX_STEP_M = 100;
/** A workout interval at or above this share of FTP is "hard": the flag waits for the recovery. */
const HARD_SHARE = 0.9;

/**
 * Watches the rider's course position and queues a summit flag when they ride over the top of a climb. While a
 * hard workout interval is running the flag waits ("don't celebrate mid-interval", MASTER.md).
 */
function useSummitWatcher(): void {
  useEffect(() => {
    let prevD: number | null = null;
    let pendingGain: number | null = null;
    return useRide.subscribe((s) => {
      const v = s.view;
      const route = getSession()?.course.route;
      if (!v || !route) {
        prevD = null;
        return;
      }
      const d = v.courseD;
      if (prevD !== null && v.direction === 1 && d > prevD && d - prevD < MAX_STEP_M) {
        for (const c of route.climbs) {
          if (c.gainM >= MIN_SUMMIT_GAIN_M && prevD < c.endD && d >= c.endD) pendingGain = c.gainM;
        }
      }
      prevD = d;
      if (pendingGain === null) return;
      const w = v.workout;
      const hard = !!w && !w.done && w.targetW !== null && w.targetW >= HARD_SHARE * getSettings().ftp;
      if (hard) return;
      useCelebrations.getState().push({ kind: 'summit', gainM: Math.round(pendingGain) });
      pendingGain = null;
    });
  }, []);
}

/** Top-centre rail for summit flags and cowbells — clear of the HUD numbers and the top bar. */
export function Celebrations() {
  const t = useT();
  const items = useCelebrations((s) => s.items);
  useSummitWatcher();
  useEffect(() => () => useCelebrations.getState().clear(), []);
  return (
    <div className="celebrations" aria-live="polite" data-testid="celebrations">
      {items.map((c) =>
        c.kind === 'summit' ? (
          <div key={c.id} className={`toast${c.leaving ? ' leaving' : ''}`} data-testid="summit-toast">
            <SummitFlag />
            <span>
              <b className="display" style={{ fontSize: 20 }}>
                {t('fun.summit')}
              </b>
              <br />
              <span className="dim small">{t('fun.summitSub', { gain: fmtNumber(c.gainM) })}</span>
            </span>
          </div>
        ) : (
          <div key={c.id} className={`toast${c.leaving ? ' leaving' : ''}`} data-testid="cheer-toast">
            <span className="avatar" style={{ background: c.color }}>
              {(c.name || '?').slice(0, 1).toUpperCase()}
            </span>
            <span>
              {c.self ? (
                t('fun.cheerYou')
              ) : (
                <>
                  <b>{c.name}</b>: {t('fun.cheer')}
                </>
              )}
            </span>
            <BellIcon className="bell" />
          </div>
        ),
      )}
    </div>
  );
}
