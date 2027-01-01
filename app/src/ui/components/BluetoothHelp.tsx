import { platform } from '@/env';
import { useT } from '@/ui/i18n';
import { useBluetooth } from '@/ui/useBluetooth';

const BEACIO = 'https://apps.apple.com/app/id6761301368';
const BLUEFY = 'https://apps.apple.com/app/id1492822055';

function isHomeScreenApp(): boolean {
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    !!window.matchMedia?.('(display-mode: standalone)').matches
  );
}

/** iPhone/iPad: Safari has no Bluetooth of its own; a free extension or browser adds it. */
function IosHelp() {
  const t = useT();
  return (
    <section className="card" data-testid="bluetooth-help-ios">
      <h2>{t('ios.title')}</h2>
      <p>{t('ios.intro')}</p>
      {isHomeScreenApp() && <p className="notice warn">{t('ios.homeScreen')}</p>}
      <div className="grid cols-2">
        <div>
          <h3>{t('ios.beacio.title')}</h3>
          <ol className="steps">
            <li>
              <a href={BEACIO} target="_blank" rel="noreferrer">
                {t('ios.beacio.install')}
              </a>
            </li>
            <li>{t('ios.beacio.allow')}</li>
            <li>{t('ios.beacio.sites')}</li>
            <li>{t('ios.beacio.reload')}</li>
          </ol>
          <button onClick={() => window.location.reload()}>{t('ios.reload')}</button>
        </div>
        <div>
          <h3>{t('ios.bluefy.title')}</h3>
          <ol className="steps">
            <li>
              <a href={BLUEFY} target="_blank" rel="noreferrer">
                {t('ios.bluefy.install')}
              </a>
            </li>
            <li>{t('ios.bluefy.open', { url: window.location.host })}</li>
          </ol>
          <p className="dim small">{t('ios.bluefy.note')}</p>
        </div>
      </div>
    </section>
  );
}

/** What to do when this browser can't reach Bluetooth devices. Shows nothing when it can. */
export function BluetoothHelp() {
  const t = useT();
  const ok = useBluetooth();
  if (ok) return null;
  const p = platform();
  if (p === 'ios') return <IosHelp />;
  const text =
    p === 'android'
      ? t('devices.noBluetooth.android')
      : p === 'linux'
        ? t('devices.noBluetooth.linux')
        : t('devices.noBluetooth.desktop');
  return (
    <p className="notice err" data-testid="bluetooth-help">
      {text}
    </p>
  );
}
