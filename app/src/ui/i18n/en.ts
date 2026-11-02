import type { MessageKey } from './de';

/**
 * English. Partial on purpose: any missing key falls back to German.
 * To complete the translation, add the remaining keys from de.ts.
 */
export const en: Partial<Record<MessageKey, string>> = {
  'nav.home': 'Home',
  'nav.devices': 'Devices',
  'nav.ride': 'Ride',
  'nav.workouts': 'Workouts',
  'nav.calendar': 'Calendar',
  'nav.routes': 'Routes',
  'nav.rides': 'Rides',
  'nav.group': 'Group ride',
  'nav.settings': 'Settings',
  'nav.debug': 'BLE debug',
  'common.save': 'Save',
  'common.cancel': 'Cancel',
  'common.delete': 'Delete',
  'common.start': 'Start',
  'common.stop': 'Stop',
  'common.close': 'Close',
  'common.back': 'Back',
  'common.connect': 'Connect',
  'common.disconnect': 'Disconnect',
  'common.reconnect': 'Reconnect',
  'common.connected': 'Connected',
  'common.disconnected': 'Disconnected',
  'home.title': 'Hello{name}!',
  'home.today': "Today's workout",
  'home.freeRide': 'Free ride',
  'ride.power': 'Power',
  'ride.cadence': 'Cadence',
  'ride.hr': 'Heart rate',
  'ride.speed': 'Speed',
  'ride.distance': 'Distance',
  'ride.elevation': 'Elevation',
  'ride.time': 'Time',
  'ride.gear': 'Gear',
  'ride.draft': 'Draft {pct} %',
  'settings.title': 'Settings',
  'settings.language': 'Language',
};
