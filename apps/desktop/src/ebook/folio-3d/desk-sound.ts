import { papers, unit, type DeskPaper } from './desk-motion';
import type { DeskDirection } from './desk-page-turn';

const samples = {
  lift: new URL('./paper-lift.wav', import.meta.url).href,
  rub: new URL('./paper-turn.wav', import.meta.url).href,
  land: new URL('./paper-land.wav', import.meta.url).href,
};

// Three reusable voices. Nothing is scheduled against a guessed page load time.
export class DeskSound {
  private players = new Map<keyof typeof samples, HTMLAudioElement>();
  private volume = 0;
  private rate = 1;
  private lastRub = -Infinity;
  private lastTurn = -Infinity;
  private count = 0;
  configure(volume: number) {
    const previous = this.volume;
    this.volume = unit(volume);
    if (!this.volume) {
      this.stop();
      return;
    }
    if (previous) {
      for (const player of this.players.values()) {
        player.volume = unit((player.volume * this.volume) / previous);
      }
    }
    if (!this.players.size && typeof Audio !== 'undefined') {
      for (const key of Object.keys(samples) as (keyof typeof samples)[]) {
        const player = new Audio(samples[key]);
        player.preservesPitch = false;
        player.preload = 'auto';
        this.players.set(key, player);
      }
    }
  }
  private play(key: keyof typeof samples, gain: number, rate = 1) {
    const player = this.players.get(key);
    if (!player || !this.volume) return;
    player.volume = unit(this.volume * gain);
    player.playbackRate = this.rate * rate;
    player.currentTime = 0;
    void player.play().catch(() => {});
  }
  private tune(paper: DeskPaper, dir: DeskDirection) {
    this.rate =
      papers[paper].pitch *
      (dir === 'prev' ? 0.96 : 1) *
      (1 + ((++this.count % 5) - 2) * 0.018);
    this.lastTurn = performance.now();
  }
  start(paper: DeskPaper, dir: DeskDirection) {
    this.stop();
    this.tune(paper, dir);
    this.play('lift', 0.74, 1.3);
  }
  friction(speed: number) {
    const now = performance.now();
    if (now - this.lastRub < 330 || speed < 0.08) return;
    this.lastRub = now;
    const energy = unit(speed / 2);
    this.play('rub', 0.32 + 0.53 * energy, 0.84 + 0.38 * energy);
  }
  land() {
    this.play('land', 0.78);
  }
  simple(paper: DeskPaper, dir: DeskDirection) {
    if (performance.now() - this.lastTurn < 140) return;
    this.tune(paper, dir);
    this.play('rub', 0.85);
  }
  stop() {
    for (const player of this.players.values()) player.pause();
    this.lastRub = -Infinity;
  }
  dispose() {
    this.stop();
    for (const player of this.players.values()) {
      player.removeAttribute('src');
      player.load();
    }
    this.players.clear();
  }
}
