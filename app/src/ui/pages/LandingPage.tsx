import { useState } from 'react';
import { Link } from 'react-router';
import { useAccount } from '@/store/account';
import { useGuestLanguage } from '@/store/guestLanguage';
import { useSettings } from '@/store/settings';
import { needsFtp } from '@/store/settingsModel';
import { ConnectWithStrava } from '@/ui/components/AccountCard';
import { Brand } from '@/ui/components/Brand';
import { WorkoutGraph } from '@/ui/components/WorkoutGraph';
import { fmtDuration, useLanguage, useT, type MessageKey } from '@/ui/i18n';
import { builtinName } from '@/routes/builtin/names';
import facts from '@/ui/site/builtinFacts.json';
import type { RouteFacts } from '@/ui/site/profile';
import { RouteFactsRow, RouteStage } from '@/ui/site/RouteStage';
import { RoutePlan } from '@/ui/site/RoutePlan';
import { SignLink } from '@/ui/site/Sign';
import { SiteFooter } from '@/ui/site/SiteFooter';
import { WeatherWindow } from '@/ui/site/WeatherWindow';
import { localizeWorkout } from '@/workouts/localize';
import { TEMPLATES } from '@/workouts/templates';
import { workoutStats } from '@/workouts/stats';
import group from '@/ui/media/group.webp';
import ride from '@/ui/media/ride.webp';

const ROUTES: RouteFacts[] = facts;
const SHOWN_WORKOUTS = ['tpl-sweetspot-3x12', 'tpl-vo2-5x3', 'tpl-endurance-60'];
const NEEDS: MessageKey[] = ['landing.need.trainer', 'landing.need.computer', 'landing.need.extra'];

function LanguageSwitch() {
  const lang = useLanguage();
  const isGuest = useSettings((s) => needsFtp(s.settings));
  const update = useSettings((s) => s.update);
  const chooseAsGuest = useGuestLanguage((s) => s.choose);
  const other = lang === 'de' ? 'en' : 'de';
  return (
    <button
      type="button"
      className="ghost"
      lang={other}
      onClick={() => (isGuest ? chooseAsGuest(other) : void update({ language: other }))}
      data-testid="landing-language"
    >
      {other === 'en' ? 'English' : 'Deutsch'}
    </button>
  );
}

/** What a visitor sees first: the world they would ride in, how it works, what they need. */
export function LandingPage() {
  const t = useT();
  const lang = useLanguage();
  const [routeId, setRouteId] = useState(ROUTES[0]!.id);
  const routes = ROUTES.map((r) => ({ ...r, name: builtinName(r, lang) }));
  const route = routes.find((r) => r.id === routeId)!;
  // A rider who already has a profile (opened from the footer) goes on to the hub instead of the first question.
  const isGuest = useSettings((s) => needsFtp(s.settings));
  const loggedIn = useAccount((s) => s.status === 'loggedIn');
  const start = isGuest ? '/start' : '/';

  return (
    <div className="landing" data-testid="landing">
      <header className="topbar">
        <div className="topbar-in">
          <Brand />
          <span className="spacer" />
          <LanguageSwitch />
          <Link className="btn primary" to={start} data-testid="landing-start-top">
            {isGuest ? t('landing.start') : t('landing.toHub')}
          </Link>
        </div>
      </header>

      <main>
        <RouteStage routes={routes} selected={route} onSelect={setRouteId} tall>
          <h1>{t('landing.title')}</h1>
          <p>{t('landing.lead')}</p>
          <SignLink to={start} testId="landing-start">
            {t('landing.start')}
          </SignLink>
        </RouteStage>
        <div className="wrap">
          <RouteFactsRow route={route} />
        </div>

        <section className="wrap landing-ride">
          <h2>{t('landing.ride.title')}</h2>
          <p>{t('landing.ride.text')}</p>
          <img src={ride} alt={t('landing.ride.alt')} width={1600} height={900} loading="lazy" />
        </section>

        <WeatherWindow />

        <section className="wrap landing-split">
          <div>
            <h2>{t('landing.own.title')}</h2>
            <p>{t('landing.own.text')}</p>
            <p>{t('landing.own.data')}</p>
          </div>
          <RoutePlan routeId={ROUTES[0]!.id} label={t('landing.own.alt')} />
        </section>

        <section className="landing-training">
          <div className="wrap">
            <div className="landing-training-text">
              <h2>{t('landing.training.title')}</h2>
              <p>{t('landing.training.text')}</p>
            </div>
            <ul>
              {SHOWN_WORKOUTS.map((id) => {
                const w = localizeWorkout(
                  TEMPLATES.find((x) => x.id === id)!,
                  lang,
                );
                return (
                  <li key={id}>
                    <WorkoutGraph steps={w.steps} ftp={250} height={110} />
                    <strong>{w.name}</strong>
                    <span>{fmtDuration(workoutStats(w.steps, 250).durationSec)}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section className="landing-group">
          <img src={group} alt="" width={1800} height={1012} loading="lazy" />
          <div className="wrap">
            <h2>{t('landing.group.title')}</h2>
            <p>{t('landing.group.text')}</p>
          </div>
        </section>

        <section className="wrap landing-split needs">
          <h2>{t('landing.need.title')}</h2>
          <dl>
            {NEEDS.map((k) => (
              <div key={k}>
                <dt>{t(k)}</dt>
                <dd>{t(`${k}.text` as MessageKey)}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="wrap landing-end">
          <h2>{t('landing.end.title')}</h2>
          <SignLink to={start} testId="landing-start-end">
            {t('landing.start')}
          </SignLink>
          {!loggedIn && isGuest && (
            <div className="landing-login">
              <p>{t('landing.end.login')}</p>
              <ConnectWithStrava />
            </div>
          )}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
