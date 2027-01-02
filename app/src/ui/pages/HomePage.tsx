import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { db } from '@/db/db';
import { discardRecovered, getRecoverable, saveRecovered } from '@/ride/manager';
import { resumeRide } from '@/ride/launch';
import { getCourse, listRoutes } from '@/routes/library';
import { useSettings } from '@/store/settings';
import { useAccount } from '@/store/account';
import { resolveDisplayName } from '@/store/settingsModel';
import type { ProcessedRoute } from '@/routes/model';
import type { RideRecord } from '@/ride/model';
import { dateLocale, fmtDuration, fmtNumber, useLanguage, useT, type Language } from '@/ui/i18n';
import { useAsync } from '@/ui/useAsync';
import { TodayCard } from '@/ui/components/TodayCard';
import { FirstStepsCard } from '@/ui/components/FirstStepsCard';
import { factsOf } from '@/ui/site/profile';
import { RouteFactsRow, RouteStage } from '@/ui/site/RouteStage';
import { RouteTile } from '@/ui/site/RouteTile';
import { SignLink } from '@/ui/site/Sign';

/** Monday 00:00 of the current week (local time). */
function weekStart(now = new Date()): number {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return d.getTime();
}

interface Week {
  rides: number;
  sec: number;
  km: number;
  climb: number;
  tss: number;
}

function weekTotals(rides: RideRecord[]): Week {
  const from = weekStart();
  const w: Week = { rides: 0, sec: 0, km: 0, climb: 0, tss: 0 };
  for (const r of rides) {
    if (r.deleted || r.startedAt < from) continue;
    w.rides++;
    w.sec += r.summary.durationSec;
    w.km += r.summary.distanceM / 1000;
    w.climb += r.summary.elevationGainM;
    w.tss += r.summary.tss;
  }
  return w;
}

/** Kilometres per weekday (0 = Monday) since Monday; 0 = not ridden. */
function kmPerDay(rides: RideRecord[]): number[] {
  const from = weekStart();
  const km = new Array<number>(7).fill(0);
  for (const r of rides) {
    if (r.deleted || r.startedAt < from) continue;
    // a very short ride still counts as a day on the bike
    km[(new Date(r.startedAt).getDay() + 6) % 7]! += Math.max(0.1, r.summary.distanceM / 1000);
  }
  return km;
}

/** Two-letter weekday labels, Monday first (2024-01-01 was a Monday). */
function stoneLabels(lang: Language): string[] {
  return Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 1 + i).toLocaleDateString(dateLocale(lang), { weekday: 'short' }).slice(0, 2),
  );
}

function fmtHours(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}`;
}

const SIGNS = 4;
const LAST_ROUTE_KEY = 'velostube.stageRoute';

function lastRoute(): string | null {
  try {
    return localStorage.getItem(LAST_ROUTE_KEY);
  } catch {
    return null;
  }
}

/** The first two built-in routes, then the rider's own and public ones, then the other built-in routes. */
function signpost(routes: ProcessedRoute[]): ProcessedRoute[] {
  const builtin = routes.filter((r) => r.meta.builtin);
  const rest = routes.filter((r) => !r.meta.builtin);
  return [...builtin.slice(0, 2), ...rest, ...builtin.slice(2)].slice(0, SIGNS);
}

export function HomePage() {
  const t = useT();
  const nav = useNavigate();
  const lang = useLanguage();
  const locale = dateLocale(lang);
  const localName = useSettings((s) => s.settings.displayName);
  const accountName = useAccount((s) => s.me?.name);
  const name = resolveDisplayName(localName, accountName);
  const { data: recoverable, reload } = useAsync(() => getRecoverable(), []);
  const { data: rides } = useAsync(
    async () => (await db.rides.orderBy('startedAt').reverse().limit(60).toArray()).filter((r) => !r.deleted),
    [],
  );
  const { data: routes } = useAsync(() => listRoutes(), []);
  const facts = useMemo(() => signpost(routes ?? []).map(factsOf), [routes]);
  const [chosen, setChosen] = useState(lastRoute);
  const selected = facts.find((f) => f.id === chosen) ?? facts[0];
  const week = weekTotals(rides ?? []);
  const days = kmPerDay(rides ?? []);
  const longestDay = Math.max(20, ...days);
  const todayIdx = (new Date().getDay() + 6) % 7;
  const today = new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });

  function choose(id: string) {
    setChosen(id);
    try {
      localStorage.setItem(LAST_ROUTE_KEY, id);
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="hub">
      {selected ? (
        <>
          <RouteStage routes={facts} selected={selected} onSelect={choose}>
            <h1>{t('home.title', { name: name ? ` ${name}` : '' })}</h1>
            <p>{today}</p>
          </RouteStage>
          <div className="wrap" data-testid="featured-route">
            <RouteFactsRow route={selected}>
              <div className="route-facts-go">
                <Link to="/fahren" data-testid="quick-free">
                  {t('home.chooseAll')}
                </Link>
                <SignLink to={`/fahren?route=${encodeURIComponent(selected.id)}`} testId="featured-ride">
                  {t('home.go')}
                </SignLink>
              </div>
            </RouteFactsRow>
          </div>
        </>
      ) : (
        <div className="stage" />
      )}

      <div className="wrap hub-body">
        {recoverable && (
          <div className="notice warn spread" data-testid="recovery-banner">
            <span>
              {t('home.recover')} ({fmtDuration(recoverable.samples.length)},{' '}
              {new Date(recoverable.startedAt).toLocaleString(locale)})
            </span>
            <div className="row">
              <button
                className="primary"
                onClick={async () => {
                  await resumeRide(recoverable, await getCourse(recoverable.routeId));
                  nav('/fahren/live');
                }}
                data-testid="recovery-resume"
              >
                {t('home.recoverResume')}
              </button>
              <button
                onClick={async () => {
                  const r = await saveRecovered(recoverable);
                  nav(`/fahrten/${r.id}`);
                }}
                data-testid="recovery-save"
              >
                {t('home.recoverSave')}
              </button>
              <button
                className="ghost"
                onClick={async () => {
                  await discardRecovered();
                  reload();
                }}
              >
                {t('home.recoverDiscard')}
              </button>
            </div>
          </div>
        )}

        {rides && <FirstStepsCard hasRides={rides.length > 0} />}

        <section className="week-summary" aria-labelledby="week-title" data-testid="week-kpis">
          <div>
            <h2 id="week-title">{t('home.weekLabel')}</h2>
            {week.rides === 0 ? (
              <p className="dim">{t('home.weekEmpty')}</p>
            ) : (
              <dl>
                <div>
                  <dt>{t('home.kpiTime')}</dt>
                  <dd>{fmtHours(week.sec)} h</dd>
                </div>
                <div>
                  <dt>{t('home.kpiDistance')}</dt>
                  <dd>{fmtNumber(week.km, 1)} km</dd>
                </div>
                <div>
                  <dt>{t('home.kpiClimb')}</dt>
                  <dd>{fmtNumber(week.climb)} m</dd>
                </div>
                <div>
                  <dt>{t('home.kpiTss')}</dt>
                  <dd>{fmtNumber(week.tss)}</dd>
                </div>
              </dl>
            )}
          </div>
          <div
            className={`week-days${week.rides > 0 ? ' ridden' : ''}`}
            role="img"
            aria-label={t('fun.weekStones', { n: days.filter((k) => k > 0).length })}
            data-testid="week-stones"
          >
            {stoneLabels(lang).map((d, i) => (
              <span key={i} className={i === todayIdx ? 'today' : ''} aria-hidden="true">
                <small>{days[i]! > 0 ? fmtNumber(days[i]!) : ''}</small>
                <i
                  className={days[i]! > 0 ? 'on' : ''}
                  style={{ height: days[i]! > 0 ? Math.round(8 + (days[i]! / longestDay) * 92) : 3 }}
                />
                {d}
              </span>
            ))}
          </div>
        </section>

        <div className="hub-columns">
          <TodayCard />
          <section aria-labelledby="last-rides">
            <div className="panel-head">
              <h2 id="last-rides">{t('home.lastRides')}</h2>
              {!!rides?.length && <Link to="/fahrten">{t('home.viewAll')}</Link>}
            </div>
            {!rides || rides.length === 0 ? (
              <p className="empty-line">{t('home.noRides')}</p>
            ) : (
              <ul className="ride-list">
                {rides.slice(0, 4).map((r) => (
                  <li key={r.id}>
                    <Link to={`/fahrten/${r.id}`}>
                      <strong>{r.name}</strong>
                      <span>{fmtNumber(r.summary.distanceM / 1000, 1)} km</span>
                      <small>
                        {new Date(r.startedAt).toLocaleDateString(locale, {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'long',
                        })}
                      </small>
                      <small>{fmtDuration(r.summary.durationSec)}</small>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <section aria-labelledby="hub-routes">
          <div className="panel-head">
            <h2 id="hub-routes">{t('home.routes')}</h2>
            <Link to="/routen">{t('home.importGpx')}</Link>
          </div>
          <div className="route-tiles">
            {(routes ?? []).slice(0, 6).map((r) => (
              <RouteTile key={r.id} route={r} />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
