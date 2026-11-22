import type { RideRecord } from '@/ride/model';
import { fmtNumber, useT } from '@/ui/i18n';
import { SummitFlag } from './SummitFlag';

/** Result of an FTP test on the summary page. The new FTP was applied automatically (SPEC §7.5). */
export function FtpProposalCard({ ride }: { ride: RideRecord }) {
  const t = useT();
  const p = ride.ftpProposal;
  if (!p) {
    if (!ride.ftpTestIncomplete) return null;
    return (
      <p className="notice warn" data-testid="ftp-incomplete">
        {t('summary.ftpIncomplete')}
      </p>
    );
  }
  const delta = p.previousFtp !== undefined ? p.proposedFtp - p.previousFtp : null;
  return (
    <div className="card ftp-result" data-testid="ftp-result">
      {delta !== null && delta > 0 && <SummitFlag />}
      <div className="ftp-result-main" style={{ flex: 1, minWidth: 0 }}>
        <h2>{t('summary.ftpUpdated', { ftp: p.proposedFtp })}</h2>
        <p className="dim small">
          {p.previousFtp !== undefined && t('summary.ftpUpdatedFrom', { old: p.previousFtp })}{' '}
          {p.kind === 'ramp-test'
            ? `0,75 × beste 1-Min.-Leistung (${Math.round(p.basisWatts)} W)`
            : `0,95 × 20-Min.-Schnitt (${Math.round(p.basisWatts)} W)`}
        </p>
      </div>
      {delta !== null && delta !== 0 && (
        <span className={`ftp-delta ${delta > 0 ? 'up' : 'down'}`}>
          {delta > 0 ? '+' : '−'}
          {fmtNumber(Math.abs(delta))} W
        </span>
      )}
    </div>
  );
}
