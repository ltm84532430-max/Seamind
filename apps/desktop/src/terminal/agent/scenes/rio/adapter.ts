import type { WorldDefinition } from '../core/contracts';
import {
  readStoredRioWeather,
  RIO_WEATHER_OPTIONS,
  writeStoredRioWeather,
  type RioWeatherPreset,
} from '../../seamind-rio-3d-weather';
export const rio: WorldDefinition = {
  id: 'rio',
  label: '里约',
  views: [
    ['overview', '全景'],
    ['christ', '基督像'],
    ['sugarloaf', '面包山'],
    ['harbor', '帆船'],
    ['city', '湾岸城'],
  ],
  weather: RIO_WEATHER_OPTIONS,
  readWeather: readStoredRioWeather,
  writeWeather: writeStoredRioWeather,
  async create(canvas, signal, invalidate, night, weather) {
    const { createRio3DWorld } = await import('../../seamind-rio-3d-engine');
    signal.throwIfAborted();
    return createRio3DWorld(
      canvas,
      signal,
      invalidate,
      night,
      weather as RioWeatherPreset,
    );
  },
};
