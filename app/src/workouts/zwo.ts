/**
 * .zwo import/export (SPEC §7.6). Maps Warmup, Cooldown, SteadyState, IntervalsT, Ramp, FreeRide.
 * Power values are fractions of FTP. Warmup/Cooldown/Ramp ramp from PowerLow (start) to PowerHigh (end).
 * Unsupported elements are ignored and reported.
 */
import { tr } from '@/ui/i18n';
import { newId, targetWatts, type Step, type Target, type Workout } from './model';

export interface ZwoImportResult {
  workout: Workout;
  warnings: string[];
  /** Names of ignored elements (unique). */
  unsupported: string[];
}

/** Values ≥ this are treated as absolute watts (Zwift files with ftpOverride / Power="200"). */
const ABSOLUTE_WATTS_THRESHOLD = 5;

function num(el: Element, name: string): number | undefined {
  const v = el.getAttribute(name);
  if (v === null || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function power(v: number | undefined): Target | undefined {
  if (v === undefined) return undefined;
  if (v >= ABSOLUTE_WATTS_THRESHOLD) return { type: 'watts', w: Math.round(v) };
  return { type: 'ftp', pct: Math.round(v * 1000) / 10 };
}

export function parseZwo(xml: string): ZwoImportResult {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new Error(tr('zwo.error.xml'));
  const root = doc.documentElement;
  if (!root || root.nodeName !== 'workout_file') throw new Error(tr('zwo.error.root'));
  const text = (tag: string) => root.getElementsByTagName(tag)[0]?.textContent?.trim() ?? '';
  const tags = Array.from(root.getElementsByTagName('tag'))
    .map((t) => t.getAttribute('name') ?? '')
    .filter(Boolean);
  const container = root.getElementsByTagName('workout')[0];
  const steps: Step[] = [];
  const unsupported = new Set<string>();
  const warnings: string[] = [];

  for (const el of Array.from(container?.children ?? [])) {
    const name = el.nodeName;
    const dur = num(el, 'Duration') ?? 0;
    for (const child of Array.from(el.children)) unsupported.add(child.nodeName);
    switch (name) {
      case 'Warmup':
      case 'Cooldown':
      case 'Ramp': {
        const lo = power(num(el, 'PowerLow') ?? num(el, 'Power'));
        const hi = power(num(el, 'PowerHigh') ?? num(el, 'Power'));
        if (!lo || !hi) {
          warnings.push(tr('zwo.noPower', { name }));
          break;
        }
        const label =
          name === 'Warmup'
            ? tr('block.name.warmup')
            : name === 'Cooldown'
              ? tr('block.name.cooldown')
              : undefined;
        steps.push({
          kind: 'ramp',
          durationSec: Math.round(dur),
          from: lo,
          to: hi,
          ...(label ? { label } : {}),
        });
        break;
      }
      case 'SteadyState': {
        const p = power(num(el, 'Power') ?? num(el, 'PowerLow'));
        if (!p) {
          warnings.push(tr('zwo.noPower', { name }));
          break;
        }
        const cad = num(el, 'Cadence');
        steps.push({
          kind: 'steady',
          durationSec: Math.round(dur),
          target: p,
          ...(cad ? { cadence: cad } : {}),
        });
        break;
      }
      case 'IntervalsT': {
        const times = Math.max(1, Math.round(num(el, 'Repeat') ?? 1));
        const onD = Math.round(num(el, 'OnDuration') ?? 0);
        const offD = Math.round(num(el, 'OffDuration') ?? 0);
        const on = power(num(el, 'OnPower') ?? num(el, 'PowerOnHigh'));
        const off = power(num(el, 'OffPower') ?? num(el, 'PowerOffLow'));
        if (!on || !off) {
          warnings.push(tr('zwo.noPower', { name }));
          break;
        }
        const cad = num(el, 'Cadence');
        const cadRest = num(el, 'CadenceResting');
        steps.push({
          kind: 'repeat',
          times,
          steps: [
            {
              kind: 'steady',
              durationSec: onD,
              target: on,
              label: tr('block.on'),
              ...(cad ? { cadence: cad } : {}),
            },
            {
              kind: 'steady',
              durationSec: offD,
              target: off,
              label: tr('block.off'),
              ...(cadRest ? { cadence: cadRest } : {}),
            },
          ],
        });
        break;
      }
      case 'FreeRide':
      case 'Freeride':
        steps.push({ kind: 'free', durationSec: Math.round(dur) });
        break;
      default:
        unsupported.add(name);
    }
  }
  const list = [...unsupported];
  if (list.length) warnings.push(tr('workouts.unsupported', { list: list.join(', ') }));
  return {
    workout: {
      id: newId('wo'),
      name: text('name') || tr('zwo.defaultName'),
      ...(text('description') ? { description: text('description') } : {}),
      tags,
      steps,
      updatedAt: Date.now(),
    },
    warnings,
    unsupported: list,
  };
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** .zwo only knows FTP fractions; fixed-watt targets are converted with the given FTP. */
function frac(t: Target, ftp: number): string {
  const f = t.type === 'ftp' ? t.pct / 100 : targetWatts(t, ftp) / ftp;
  return (Math.round(f * 1000) / 1000).toString();
}

export function toZwo(w: Workout, ftp: number): string {
  const lines: string[] = [];
  const emit = (steps: Step[], first: boolean, last: boolean) => {
    steps.forEach((s, i) => {
      const isFirst = first && i === 0;
      const isLast = last && i === steps.length - 1;
      switch (s.kind) {
        case 'steady':
          lines.push(
            `    <SteadyState Duration="${s.durationSec}" Power="${frac(s.target, ftp)}"${s.cadence ? ` Cadence="${s.cadence}"` : ''}/>`,
          );
          break;
        case 'ramp': {
          const tag = isFirst ? 'Warmup' : isLast ? 'Cooldown' : 'Ramp';
          lines.push(
            `    <${tag} Duration="${s.durationSec}" PowerLow="${frac(s.from, ftp)}" PowerHigh="${frac(s.to, ftp)}"/>`,
          );
          break;
        }
        case 'free':
          lines.push(`    <FreeRide Duration="${s.durationSec}"/>`);
          break;
        case 'repeat': {
          const [on, off] = s.steps;
          if (s.steps.length === 2 && on?.kind === 'steady' && off?.kind === 'steady') {
            lines.push(
              `    <IntervalsT Repeat="${s.times}" OnDuration="${on.durationSec}" OffDuration="${off.durationSec}" OnPower="${frac(on.target, ftp)}" OffPower="${frac(off.target, ftp)}"${on.cadence ? ` Cadence="${on.cadence}"` : ''}${off.cadence ? ` CadenceResting="${off.cadence}"` : ''}/>`,
            );
          } else {
            for (let k = 0; k < s.times; k++) emit(s.steps, false, false);
          }
          break;
        }
      }
    });
  };
  emit(w.steps, true, true);
  return [
    '<workout_file>',
    '  <author>VeloStube</author>',
    `  <name>${esc(w.name)}</name>`,
    `  <description>${esc(w.description ?? '')}</description>`,
    '  <sportType>bike</sportType>',
    `  <tags>${w.tags.map((t) => `<tag name="${esc(t)}"/>`).join('')}</tags>`,
    '  <workout>',
    ...lines,
    '  </workout>',
    '</workout_file>',
    '',
  ].join('\n');
}
