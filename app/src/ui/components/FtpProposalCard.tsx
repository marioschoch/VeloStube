import { db } from '@/db/db';
import type { RideRecord } from '@/ride/model';
import { useSettings } from '@/store/settings';
import { useT } from '@/ui/i18n';

/** FTP proposal after a ramp or 20-min test — the user confirms (SPEC §7.5). */
export function FtpProposalCard({ ride, onChange }: { ride: RideRecord; onChange: () => void }) {
  const t = useT();
  const current = useSettings((s) => s.settings.ftp);
  const p = ride.ftpProposal;
  if (!p) return null;
  if (p.accepted) {
    return (
      <p className="notice" data-testid="ftp-accepted">
        {t('summary.ftpAccepted')} ({p.proposedFtp} W)
      </p>
    );
  }
  return (
    <div className="card spread" data-testid="ftp-proposal">
      <div>
        <h2 style={{ margin: 0 }}>{t('summary.ftpProposal', { ftp: p.proposedFtp, old: current })}</h2>
        <p className="dim small">
          {p.kind === 'ramp-test'
            ? `0,75 × beste 1-Min.-Leistung (${Math.round(p.basisWatts)} W)`
            : `0,95 × 20-Min.-Schnitt (${Math.round(p.basisWatts)} W)`}
        </p>
      </div>
      <button
        className="primary big"
        onClick={async () => {
          await useSettings.getState().update({ ftp: p.proposedFtp });
          await db.rides.update(ride.id, { ftpProposal: { ...p, accepted: true }, updatedAt: Date.now() });
          onChange();
        }}
        data-testid="ftp-accept"
      >
        {t('summary.ftpAccept')}
      </button>
    </div>
  );
}
