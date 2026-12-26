const files: Record<string, HTMLAudioElement> = {}

function play(name: 'sent' | 'received' | 'pop', volume: number) {
  const a = (files[name] ??= new Audio(`/sounds/${name}.wav`))
  a.volume = volume
  a.currentTime = 0
  a.play().catch(() => {}) // browsers block sound until the first click
}

export const sfx = {
  sent: () => play('sent', 0.35),
  received: () => play('received', 0.4),
  pop: () => play('pop', 0.55),
}

// ── ringing: generated tones, so there is nothing to download ──
let ctx: AudioContext | null = null
let stopTone: (() => void) | null = null

function loop(notes: [freqs: number[], at: number, length: number][], period: number, volume: number) {
  ring.stop()
  try {
    ctx ??= new AudioContext()
    void ctx.resume().catch(() => {})
  } catch {
    return
  }
  const c = ctx
  const out = c.createGain()
  out.gain.value = volume
  out.connect(c.destination)
  const once = () => {
    if (c.state !== 'running') return
    for (const [freqs, at, length] of notes)
      for (const f of freqs) {
        const o = c.createOscillator()
        const g = c.createGain()
        const t = c.currentTime + at
        o.frequency.value = f
        g.gain.setValueAtTime(0, t)
        g.gain.linearRampToValueAtTime(1, t + 0.02)
        g.gain.setValueAtTime(1, t + length - 0.05)
        g.gain.linearRampToValueAtTime(0, t + length)
        o.connect(g).connect(out)
        o.start(t)
        o.stop(t + length)
      }
  }
  const first = window.setTimeout(once, 60)
  const timer = window.setInterval(once, period)
  stopTone = () => {
    clearTimeout(first)
    clearInterval(timer)
    out.disconnect()
  }
}

export const ring = {
  incoming: () => loop([[[659, 830], 0, 0.22], [[784, 988], 0.26, 0.22], [[659, 830], 0.52, 0.22], [[784, 988], 0.78, 0.36]], 2600, 0.12),
  outgoing: () => loop([[[440, 480], 0, 1.4]], 4000, 0.06),
  stop() {
    stopTone?.()
    stopTone = null
  },
}
