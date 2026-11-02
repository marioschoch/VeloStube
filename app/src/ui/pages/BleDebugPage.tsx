import { useEffect, useRef, useState } from 'react';
import type { BleDevice, GattCharacteristic, GattService } from '@/ble/types';
import { fromHex, toHex } from '@/ble/bytes';
import { requestRealDevice } from '@/ble/transport';
import { shortName, uuid128 } from '@/ble/uuids';
import { listSimDevices } from '@/devices/sim/simDevices';
import { SIM_MODE, hasWebBluetooth } from '@/env';
import { useT } from '@/ui/i18n';

interface LogEntry {
  t: number;
  /** ms since the log started */
  rel: number;
  kind: 'notify' | 'read' | 'write' | 'write-nr' | 'info' | 'error' | 'adv';
  service?: string;
  char?: string;
  hex?: string;
  note?: string;
}

interface CharInfo {
  service: GattService;
  char: GattCharacteristic;
  props: string[];
}

function propsOf(c: GattCharacteristic): string[] {
  const p = c.properties;
  return [
    p.read && 'read',
    p.write && 'write',
    p.writeWithoutResponse && 'writeNR',
    p.notify && 'notify',
    p.indicate && 'indicate',
  ].filter(Boolean) as string[];
}

function ascii(hex: string): string {
  try {
    return Array.from(fromHex(hex), (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
  } catch {
    return '';
  }
}

/** BLE debug page (SPEC §4.6): list services/characteristics, subscribe, read, write hex, export the log. */
export function BleDebugPage() {
  const t = useT();
  const [device, setDevice] = useState<BleDevice | null>(null);
  const [chars, setChars] = useState<CharInfo[]>([]);
  const [subscribed, setSubscribed] = useState<Record<string, () => void>>({});
  const [log, setLog] = useState<LogEntry[]>([]);
  const [extraServices, setExtraServices] = useState('');
  const [writeHex, setWriteHex] = useState<Record<string, string>>({});
  const [simId, setSimId] = useState('');
  const [busy, setBusy] = useState(false);
  const start = useRef(Date.now());

  const add = (e: Omit<LogEntry, 't' | 'rel'>) => {
    const now = Date.now();
    setLog((l) => [...l.slice(-4999), { ...e, t: now, rel: now - start.current }]);
  };

  useEffect(
    () => () => {
      for (const u of Object.values(subscribed)) u();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  async function connect(d: BleDevice) {
    setBusy(true);
    try {
      for (const u of Object.values(subscribed)) u();
      setSubscribed({});
      setDevice(d);
      add({ kind: 'info', note: `connecting to ${d.name ?? d.id}` });
      const gatt = d.gatt;
      if (!gatt) throw new Error('no GATT');
      const server = gatt.connected ? gatt : await gatt.connect();
      d.addEventListener('gattserverdisconnected', () =>
        add({ kind: 'info', note: 'gattserverdisconnected' }),
      );
      const services = await server.getPrimaryServices();
      const list: CharInfo[] = [];
      for (const s of services) {
        try {
          const cs = await s.getCharacteristics();
          for (const c of cs) list.push({ service: s, char: c, props: propsOf(c) });
        } catch (err) {
          add({ kind: 'error', service: s.uuid, note: `getCharacteristics failed: ${String(err)}` });
        }
      }
      setChars(list);
      add({ kind: 'info', note: `connected: ${services.length} services, ${list.length} characteristics` });
    } catch (err) {
      add({ kind: 'error', note: String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function pickReal() {
    try {
      const extra = extraServices
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => uuid128(s));
      const d = await requestRealDevice('debug', extra);
      await connect(d);
    } catch (err) {
      add({ kind: 'error', note: String(err) });
    }
  }

  async function watchAds() {
    const d = device as unknown as BluetoothDevice | null;
    if (!d || typeof d.watchAdvertisements !== 'function') {
      add({
        kind: 'error',
        note: 'watchAdvertisements() not available (enable chrome://flags/#enable-experimental-web-platform-features)',
      });
      return;
    }
    d.addEventListener('advertisementreceived', (ev: Event) => {
      const a = ev as BluetoothAdvertisingEvent;
      const parts: string[] = [`rssi ${a.rssi}`];
      a.manufacturerData.forEach((v, company) =>
        parts.push(`mfr 0x${company.toString(16).padStart(4, '0')}: ${toHex(v)}`),
      );
      a.serviceData.forEach((v, uuid) => parts.push(`svc ${shortName(String(uuid))}: ${toHex(v)}`));
      add({ kind: 'adv', note: parts.join(' | ') });
    });
    await d.watchAdvertisements();
    add({ kind: 'info', note: 'watching advertisements' });
  }

  function key(ci: CharInfo) {
    return `${ci.service.uuid}/${ci.char.uuid}`;
  }

  async function toggleSubscribe(ci: CharInfo) {
    const k = key(ci);
    const existing = subscribed[k];
    if (existing) {
      existing();
      setSubscribed((s) => {
        const n = { ...s };
        delete n[k];
        return n;
      });
      add({ kind: 'info', char: ci.char.uuid, note: 'unsubscribed' });
      return;
    }
    const handler = (ev: Event) => {
      const v = (ev.target as GattCharacteristic).value ?? ci.char.value;
      if (v) add({ kind: 'notify', service: ci.service.uuid, char: ci.char.uuid, hex: toHex(v) });
    };
    try {
      ci.char.addEventListener('characteristicvaluechanged', handler);
      await ci.char.startNotifications();
      setSubscribed((s) => ({
        ...s,
        [k]: () => {
          ci.char.removeEventListener('characteristicvaluechanged', handler);
          void ci.char.stopNotifications().catch(() => undefined);
        },
      }));
      add({ kind: 'info', char: ci.char.uuid, note: 'subscribed' });
    } catch (err) {
      ci.char.removeEventListener('characteristicvaluechanged', handler);
      add({ kind: 'error', char: ci.char.uuid, note: `subscribe failed: ${String(err)}` });
    }
  }

  async function read(ci: CharInfo) {
    try {
      const v = await ci.char.readValue();
      const hex = toHex(v);
      add({ kind: 'read', service: ci.service.uuid, char: ci.char.uuid, hex, note: ascii(hex) });
    } catch (err) {
      add({ kind: 'error', char: ci.char.uuid, note: `read failed: ${String(err)}` });
    }
  }

  async function write(ci: CharInfo, withResponse: boolean) {
    const hex = writeHex[key(ci)] ?? '';
    try {
      const bytes = fromHex(hex);
      if (withResponse) await ci.char.writeValueWithResponse(bytes);
      else await ci.char.writeValueWithoutResponse(bytes);
      add({
        kind: withResponse ? 'write' : 'write-nr',
        service: ci.service.uuid,
        char: ci.char.uuid,
        hex: toHex(bytes),
      });
    } catch (err) {
      add({ kind: 'error', char: ci.char.uuid, note: `write failed: ${String(err)}` });
    }
  }

  function exportJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      userAgent: navigator.userAgent,
      device: device ? { id: device.id, name: device.name ?? null, simulated: !!device.simulated } : null,
      characteristics: chars.map((c) => ({ service: c.service.uuid, uuid: c.char.uuid, props: c.props })),
      log,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `velostube-ble-${(device?.name ?? 'device').replace(/\W+/g, '_')}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const sims = SIM_MODE ? listSimDevices() : [];

  return (
    <div className="grid">
      <h1>{t('debug.title')}</h1>
      <div className="card grid">
        <div className="row">
          {hasWebBluetooth() && (
            <>
              <button
                className="primary"
                onClick={() => void pickReal()}
                disabled={busy}
                data-testid="debug-pick"
              >
                {t('debug.pick')}
              </button>
              <input
                style={{ minWidth: 320 }}
                placeholder="Zusätzliche Service-UUIDs (optional, Komma-getrennt)"
                value={extraServices}
                onChange={(e) => setExtraServices(e.target.value)}
              />
            </>
          )}
          {SIM_MODE && (
            <>
              <select value={simId} onChange={(e) => setSimId(e.target.value)} data-testid="debug-sim-select">
                <option value="">{t('debug.pickSim')} …</option>
                {sims.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <button
                disabled={!simId || busy}
                onClick={() => {
                  const d = sims.find((x) => x.id === simId);
                  if (d) void connect(d);
                }}
                data-testid="debug-sim-connect"
              >
                {t('common.connect')}
              </button>
            </>
          )}
          {device && !device.simulated && (
            <button onClick={() => void watchAds()}>Advertisements beobachten</button>
          )}
        </div>
        {device && (
          <p className="dim" data-testid="debug-device">
            {device.name ?? '(ohne Name)'} · <span className="mono small">{device.id}</span>
          </p>
        )}
      </div>

      {chars.length > 0 && (
        <div className="card">
          <h2>{t('debug.services')}</h2>
          <table className="list" data-testid="debug-chars">
            <thead>
              <tr>
                <th>Service</th>
                <th>Characteristic</th>
                <th>Props</th>
                <th>Aktionen</th>
              </tr>
            </thead>
            <tbody>
              {chars.map((ci) => {
                const k = key(ci);
                return (
                  <tr key={k}>
                    <td className="mono small">{shortName(ci.service.uuid)}</td>
                    <td className="mono small">{shortName(ci.char.uuid)}</td>
                    <td className="small">{ci.props.join(' ')}</td>
                    <td>
                      <div className="row">
                        {ci.char.properties.read && (
                          <button onClick={() => void read(ci)}>{t('debug.read')}</button>
                        )}
                        {(ci.char.properties.notify || ci.char.properties.indicate) && (
                          <button
                            onClick={() => void toggleSubscribe(ci)}
                            data-testid={`sub-${ci.char.uuid}`}
                          >
                            {subscribed[k] ? t('debug.unsubscribe') : t('debug.subscribe')}
                          </button>
                        )}
                        {(ci.char.properties.write || ci.char.properties.writeWithoutResponse) && (
                          <>
                            <input
                              className="mono"
                              placeholder="hex, z.B. 00 oder 05 c8 00"
                              value={writeHex[k] ?? ''}
                              onChange={(e) => setWriteHex((w) => ({ ...w, [k]: e.target.value }))}
                              data-testid={`hex-${ci.char.uuid}`}
                            />
                            {ci.char.properties.write && (
                              <button
                                onClick={() => void write(ci, true)}
                                data-testid={`write-${ci.char.uuid}`}
                              >
                                {t('debug.write')}
                              </button>
                            )}
                            {ci.char.properties.writeWithoutResponse && (
                              <button onClick={() => void write(ci, false)}>{t('debug.write')} (NR)</button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="card">
        <div className="spread">
          <h2>
            {t('debug.log')} ({log.length})
          </h2>
          <div className="row">
            <button onClick={exportJson} disabled={log.length === 0} data-testid="debug-export">
              {t('debug.exportJson')}
            </button>
            <button className="ghost" onClick={() => setLog([])}>
              {t('debug.clear')}
            </button>
          </div>
        </div>
        <div
          className="mono small"
          style={{ maxHeight: 420, overflowY: 'auto', background: 'var(--bg)', padding: 10, borderRadius: 8 }}
          data-testid="debug-log"
        >
          {log
            .slice(-400)
            .reverse()
            .map((e, i) => (
              <div
                key={`${e.t}-${i}`}
                className={e.kind === 'error' ? 'zone-6' : e.kind === 'notify' ? '' : 'dim'}
              >
                {new Date(e.t).toISOString().slice(11, 23)} +{(e.rel / 1000).toFixed(3)}s {e.kind.padEnd(8)}{' '}
                {e.char ? shortName(e.char).split(' ')[0] : ''} {e.hex ?? ''} {e.note ?? ''}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
