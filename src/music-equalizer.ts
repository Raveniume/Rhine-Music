export const eqFrequencies = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const eqPresets = [
  { name: '平直', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: '清澈人声', gains: [0, 0, -0.5, -1.5, -0.5, 0, 1.5, 1, -0.5, -0.5] },
  { name: '低频增强', gains: [4, 3.5, 2, 0, -0.5, 0, 0, 0, 0, 0] },
  { name: '轻柔夜听', gains: [0, 0.5, 0.5, 0, 0, 0, 0.5, -1, -2, -1.5] },
  { name: '器乐细节', gains: [0, 0, 0, -0.5, -0.5, 0, 0.5, 1, 1, 1] },
];
// Constrained 10-band fits to AutoEq's smoothed correction, referenced to
// 600–1200 Hz, tapered above 6 kHz. Sources and fitting criteria in NOTICE.
export const headphoneProfiles = [
  { id: 'off', name: '关闭', gains: eqPresets[0].gains },
  { id: 'xm6', name: 'WH-1000XM6', gains: [-4, -4, -4, -2.5, -1.5, 1.5, -2, -1.5, 1.5, 0.5] },
  { id: 'pro', name: 'AirPods Pro 1', gains: [-0.5, -1, -2, -4, -1.5, 1, -4, 0.5, -0.5, 0] },
  { id: 'pro2', name: 'AirPods Pro 2', gains: [-1, 2, 0.5, -1, -1, 0, 2, 1.5, 1, 0.5] },
];
export interface EqualizerSettings { enabled: boolean; gains: number[]; trim: number; custom?: number[]; headphone?: string }
export function combinedGains(settings: EqualizerSettings) {
  const profile = headphoneProfiles.find(p => p.id === settings.headphone);
  if (!profile || profile.id === 'off') return settings.gains;
  return settings.gains.map((value,i) => gain(value + profile.gains[i]));
}
function gain(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(-12, Math.min(12, Math.round(value * 2) / 2)) : 0;
}
export function readEqualizer(value?: Partial<EqualizerSettings> | null): EqualizerSettings {
  const values = Array.isArray(value?.gains) ? value.gains.map(gain) : [];
  const legacy = [80, 250, 1000, 4000, 10000];
  const gains = eqFrequencies.map((hz, i) => {
    if (values.length !== legacy.length) return values[i] ?? 0;
    const high = legacy.findIndex(f => f >= hz);
    if (high <= 0) return values[high === 0 ? 0 : values.length - 1];
    const fraction = Math.log(hz / legacy[high - 1]) / Math.log(legacy[high] / legacy[high - 1]);
    return gain(values[high - 1] + fraction * (values[high] - values[high - 1]));
  });
  const custom = Array.isArray(value?.custom) && value.custom.length === gains.length ? value.custom.map(gain) : undefined;
  const headphone = headphoneProfiles.find(p => p.id === value?.headphone)?.id ?? 'off';
  return { enabled: value?.enabled === true, gains, trim: Math.min(0, gain(value?.trim)), custom, headphone };
}

function makeBand(context: BaseAudioContext, i: number) {
  const band = context.createBiquadFilter();
  band.type = i === 0 ? 'lowshelf' : i === eqFrequencies.length - 1 ? 'highshelf' : 'peaking';
  band.frequency.value = Math.min(eqFrequencies[i], context.sampleRate * .49);
  band.Q.value = Math.SQRT2;
  return band;
}

// A single offline graph serves both the UI and the player. Measurements never
// use the playback nodes, whose gains may still be ramping from the last edit.
function createMeter(sampleRate: number) {
  const context = new OfflineAudioContext(1, 1, sampleRate);
  const filters = eqFrequencies.map((_,i) => makeBand(context,i));
  const bins = Float32Array.from({ length: 401 }, (_, i) => Math.min(sampleRate * .499, 31.25 * 2 ** (i / 40 - .5)));
  const magnitude = new Float32Array(bins.length), phase = new Float32Array(bins.length);
  const db = new Float32Array(bins.length);
  let previous: number[] = [];
  let compensation = 0;
  return { sampleRate, measure(gains: number[]) {
    if (!gains.every((g,i) => g === previous[i])) {
      db.fill(0);
      gains.forEach((value, i) => {
        if (!value || eqFrequencies[i] >= sampleRate / 2) return;
        const filter = filters[i];
        filter.gain.value = value;
        filter.getFrequencyResponse(bins, magnitude, phase);
        for (let j = 0; j < bins.length; j++) db[j] += 20 * Math.log10(magnitude[j]);
      });
      const treble = eqFrequencies.at(-1)! < sampleRate / 2 ? gains.at(-1)! : 0;
      const peak = Math.max(0, ...db, gains[0], treble);
      compensation = peak > .01 ? -Math.ceil(peak * 10) / 10 - .5 : 0;
      previous = [...gains];
    }
    return { db, compensation };
  }};
}
let meter: ReturnType<typeof createMeter> | undefined;
export function measureEqualizer(sampleRate: number, gains: number[]) {
  if (!meter || meter.sampleRate !== sampleRate) meter = createMeter(sampleRate);
  return meter.measure(gains);
}

/** The analyser stays on its own branch. Only allocate filters after the first edit. */
export class EqualizerOutput {
  private headroom?: GainNode;
  private bands: BiquadFilterNode[] = [];
  private bypassTimer?: ReturnType<typeof setTimeout>;
  private readonly context: BaseAudioContext;
  private readonly input: AudioNode;
  constructor(context: BaseAudioContext, input: AudioNode) {
    this.context = context; this.input = input;
    input.connect(context.destination);
  }
  configure(settings: EqualizerSettings) {
    const gains = combinedGains(settings);
    const active = settings.enabled && (settings.trim !== 0 || gains.some(Boolean));
    if (!this.headroom && !active) return;
    clearTimeout(this.bypassTimer);
    if (!this.headroom) {
      this.headroom = this.context.createGain();
      this.bands = eqFrequencies.map((_, i) => makeBand(this.context, i));
      this.bands.reduce<AudioNode>((node, band) => node.connect(band), this.headroom).connect(this.context.destination);
      this.input.disconnect(this.context.destination);
      this.input.connect(this.headroom);
    }
    const now = this.context.currentTime;
    const level = active ? measureEqualizer(this.context.sampleRate, gains).compensation + settings.trim : 0;
    const target = 10 ** (level / 20);
    const preamp = this.headroom.gain;
    preamp.setTargetAtTime(target, now, target < preamp.value ? .004 : .035);
    this.bands.forEach((band, i) => {
      const gain = active && eqFrequencies[i] < this.context.sampleRate / 2 ? gains[i] : 0;
      band.gain.setTargetAtTime(gain, now, .012);
    });
    if (!active) this.bypassTimer = setTimeout(() => {
      if (!this.headroom) return;
      this.input.disconnect(this.headroom);
      this.input.connect(this.context.destination);
      this.dispose();
    }, 300);
  }
  dispose() {
    clearTimeout(this.bypassTimer);
    this.headroom?.disconnect();
    this.headroom = undefined;
    for (const band of this.bands) band.disconnect();
    this.bands = [];
  }
}
