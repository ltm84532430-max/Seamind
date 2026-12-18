import type { WorldDefinition } from '../../core/contracts';
export const views = [
  ['overview', '雾港'],
  ['bay', '海湾'],
  ['avenue', '楼间'],
  ['span', '光轨'],
  ['spire', '尖塔'],
] as const;
export const weatherOptions = [
  { id: 'clear', label: '晴夜', hint: '通透夜空与远岸灯火' },
  { id: 'mist', label: '海雾', hint: '低空海雾，桥塔隐入远岸' },
  { id: 'rain', label: '细雨', hint: '细雨、车灯和潮湿路面' },
  { id: 'after', label: '雨后', hint: '蓝调时刻，街面保留积水与灯影' },
] as const;
const key = 'seamind.agent.losAngeles.v1.';
function read(field: string, options: readonly string[], fallback: string) {
  try {
    const v = localStorage.getItem(key + field);
    if (v && options.includes(v)) return v;
  } catch {
    /* unavailable storage */
  }
  return fallback;
}
function write(field: string, value: string) {
  try {
    localStorage.setItem(key + field, value);
  } catch {
    /* optional persistence */
  }
}
export const losAngeles: WorldDefinition = {
  id: 'la',
  label: '洛杉矶',
  views,
  weather: weatherOptions,
  readWeather: () =>
    read(
      'weather',
      weatherOptions.map((w) => w.id),
      'after',
    ),
  writeWeather: (id) => write('weather', id),
  readView: () =>
    read(
      'view',
      views.map((v) => v[0]),
      'overview',
    ),
  writeView: (id) => write('view', id),
  async create(canvas, signal, invalidate, night, weather) {
    const { createHarbor } = await import('../index');
    signal.throwIfAborted();
    return createHarbor(canvas, signal, invalidate, night, weather);
  },
};
