/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Whether the dashboard shows its amounts. Hidden every time the app opens, and
 * again when it goes to the background, because on a phone coming back from
 * there is how the app is opened. Never saved: remembering "shown" would defeat it.
 */

import { useSyncExternalStore } from 'react';

let visible = false;
const listeners = new Set<() => void>();

export function setAmountsVisible(next: boolean) {
  visible = next;
  listeners.forEach((l) => l());
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') setAmountsVisible(false);
});

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

export const useAmountsVisible = () => useSyncExternalStore(subscribe, () => visible);
