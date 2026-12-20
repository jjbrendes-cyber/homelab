// From 0ne1, my private home hub. Published on its own as an example.

// Roku TVs can be controlled over the home network with Roku's own
// "External Control Protocol" (port 8060). No account or app needed; the TV
// setting "Control by mobile apps" must be on (it is by default).

export const ROKU_ACTIONS = {
  'Play / pause': { key: 'Play' },
  'Volume up': { key: 'VolumeUp' },
  'Volume down': { key: 'VolumeDown' },
  Mute: { key: 'VolumeMute' },
  Home: { key: 'Home' },
  'Turn off': { key: 'PowerOff' },
  'Turn on': { key: 'PowerOn' },
  YouTube: { app: '837' },
  Netflix: { app: '12' },
};

export function rokuRequest(ip, action) {
  const a = ROKU_ACTIONS[action];
  if (!a) return null;
  const base = `http://${ip}:8060`;
  return a.key ? `${base}/keypress/${a.key}` : `${base}/launch/${a.app}`;
}

export async function rokuDo(ip, action, fetchImpl = fetch) {
  const url = rokuRequest(ip, action);
  if (!url) throw new Error(`Roku can't do "${action}"`);
  const res = await fetchImpl(url, { method: 'POST', signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`The TV answered ${res.status}. Is "Control by mobile apps" on?`);
  return { ok: true };
}

export function parseRokuInfo(xml) {
  const get = (tag) => (String(xml).match(new RegExp(`<${tag}>([^<]*)</${tag}>`)) || [])[1] || null;
  return { name: get('friendly-device-name'), model: get('model-name'), power: get('power-mode') };
}

export async function rokuInfo(ip) {
  try {
    const res = await fetch(`http://${ip}:8060/query/device-info`, { signal: AbortSignal.timeout(3000) });
    return parseRokuInfo(await res.text());
  } catch {
    return null;
  }
}
