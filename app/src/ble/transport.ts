import type { BleDevice, DeviceRole } from './types';
import { ALL_OPTIONAL_SERVICES, UUID, uuid128 } from './uuids';

export const ZWIFT_COMPANY_ID = 0x094a;

/** Chooser filters per role. Optional services must be listed up front (Web Bluetooth security model). */
export function requestOptionsFor(role: DeviceRole, extraServices: string[] = []): RequestDeviceOptions {
  const optionalServices = [...new Set([...ALL_OPTIONAL_SERVICES, ...extraServices.map((s) => uuid128(s))])];
  switch (role) {
    case 'trainer':
      return {
        filters: [
          { services: [UUID.FTMS] },
          { services: [UUID.FEC] },
          { services: [UUID.CPS] },
          { namePrefix: 'KICKR' },
          { namePrefix: 'Tacx' },
        ],
        optionalServices,
      };
    case 'hr':
      return { filters: [{ services: [UUID.HRS] }], optionalServices };
    case 'power':
      return { filters: [{ services: [UUID.CPS] }], optionalServices };
    case 'click':
      return {
        filters: [
          { namePrefix: 'Zwift' },
          { manufacturerData: [{ companyIdentifier: ZWIFT_COMPANY_ID }] },
          { services: [UUID.ZWIFT] },
        ],
        optionalServices,
        optionalManufacturerData: [ZWIFT_COMPANY_ID],
      } as RequestDeviceOptions;
    case 'debug':
    default:
      return {
        acceptAllDevices: true,
        optionalServices,
        optionalManufacturerData: [ZWIFT_COMPANY_ID],
      } as RequestDeviceOptions;
  }
}

export async function requestRealDevice(role: DeviceRole, extraServices: string[] = []): Promise<BleDevice> {
  if (typeof navigator === 'undefined' || !navigator.bluetooth) {
    throw new Error('Web Bluetooth is not available');
  }
  const device = await navigator.bluetooth.requestDevice(requestOptionsFor(role, extraServices));
  return device as unknown as BleDevice;
}
