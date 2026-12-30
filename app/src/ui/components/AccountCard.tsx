import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { useAccount } from '@/store/account';
import { api } from '@/sync/api';
import { syncNow } from '@/sync/sync';
import { dateLocale, useLanguage, useT } from '@/ui/i18n';

/** Official-style "Connect with Strava" button (Strava brand guidelines: orange #FC5200, white text). */
export function ConnectWithStrava() {
  return (
    <a className="strava-connect" href={api.loginUrl()} data-testid="strava-connect">
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
        <path
          fill="#fff"
          d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169"
        />
      </svg>
      Connect with Strava
    </a>
  );
}

export function PoweredByStrava() {
  return <span className="powered-by-strava">Powered by Strava</span>;
}

/** `embedded`: inside a settings section that already names it (no own card frame or title). */
export function AccountCard({ embedded = false }: { embedded?: boolean }) {
  const t = useT();
  const lang = useLanguage();
  const acc = useAccount();
  const [params] = useSearchParams();
  const login = params.get('login');

  useEffect(() => {
    if (login === 'ok') void acc.refresh().then(() => syncNow());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [login]);

  return (
    <div className={embedded ? 'grid' : 'card grid'} data-testid="account-card">
      <div className="spread">
        {!embedded && <h2>{t('settings.account')}</h2>}
        <PoweredByStrava />
      </div>
      {login && login !== 'ok' && (
        <p className="notice err small">{t('account.loginFailed', { reason: login })}</p>
      )}
      {acc.status === 'loggedIn' && acc.me ? (
        <>
          <p data-testid="account-name">
            {t('settings.loggedInAs', { name: acc.me.name })} ·{' '}
            {acc.me.stravaConnected ? t('account.stravaOn') : t('account.stravaOff')}
          </p>
          <div className="row">
            <button onClick={() => void syncNow()} disabled={acc.syncing} data-testid="sync-now">
              {acc.syncing ? t('settings.syncing') : t('settings.sync')}
            </button>
            <button className="ghost" onClick={() => void acc.logout()}>
              {t('settings.logout')}
            </button>
            <button
              className="danger"
              onClick={async () => {
                await api.disconnect().catch(() => undefined);
                await acc.refresh();
              }}
            >
              {t('account.disconnect')}
            </button>
          </div>
          <p className="dim small">
            {acc.lastSyncAt
              ? t('account.lastSync', { date: new Date(acc.lastSyncAt).toLocaleString(dateLocale(lang)) })
              : t('account.neverSynced')}
            {acc.syncError ? ` · ${t('common.error')}: ${acc.syncError}` : ''}
          </p>
        </>
      ) : (
        <>
          <p className="dim">{acc.status === 'offline' ? t('account.offline') : t('settings.guest')}</p>
          <div>
            <ConnectWithStrava />
          </div>
          <p className="dim small">{t('settings.accountHint')}</p>
        </>
      )}
    </div>
  );
}
