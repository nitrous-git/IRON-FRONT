// All voices are synthesized locally. Short, high-rate transients are rendered
// once to PCM. Engines and the score are mixed continuously on the audio clock.
const TAU = Math.PI * 2
const { sin, exp, tanh, min, max, sqrt, random } = Math
const rand = () => random() * 2 - 1

function synthesize(context) {
  const sounds = {}
  const rate = 32000
  let seed = 735272
  function render(name, seconds, sample, loop = false) {
    const n = Math.ceil(rate * seconds)
    const buffer = context
      ? context.createBuffer(1, n, rate)
      : new AudioBuffer({ numberOfChannels: 1, length: n, sampleRate: rate })
    const data = buffer.getChannelData(0)
    let low = 0, mid = 0, sub = 0, average = 0
    for (let i = 0; i < n; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0
      const white = seed / 2147483648
      mid += 0.26 * (white - mid)
      low += 0.053 * (white - low)
      sub += 0.012 * (white - sub)
      const x = sample(i / rate, white - mid, mid * 2, low * 5, sub * 11)
      // Remove DC offset, then soft clip before summing multiple voices.
      average += 0.002 * (x - average)
      data[i] = tanh(x - average) * (loop ? 1 : min(1, i / 14, (n - i) / 440))
    }
    if (loop) {
      // Crossfade independent stretches of noise at the loop seam.
      const blend = 2400
      for (let i = 0; i < blend; i++) {
        const f = i / blend
        data[i] = data[i] * sqrt(f) + data[n - blend + i] * sqrt(1 - f)
      }
    }
    sounds[name] = { buffer, end: loop ? (n - 2400) / rate : seconds }
  }
  const note = (t, hz) => sin(TAU * hz * t)
  // The integral of a decaying exponential produces a continuous pitch drop.
  const hit = (t, base, deviation, decay) => sin(TAU * (base * t + deviation * (1 - exp(-decay * t)) / decay))
  render('cannon', 0.49, (t, air, fuzz, low, sub) => {
    const shell = hit(t, 76, 198, 148) * exp(-t * 28)
    const latch = t > 0.039 ? (note(t, 1922) * 0.22 + fuzz * 0.42) * exp(-170 * (t - 0.039)) : 0
    return air * 1.37 * exp(-91 * t) + fuzz * exp(-42 * t) + shell * 1.49 +
      low * 0.72 * exp(-20 * t) + sub * 0.41 * exp(-12 * t) + latch
  })
  render('launch', 0.63, (t, air, fuzz, low) =>
    (hit(t, 58, 126, 47) + fuzz * 0.75) * exp(-21 * t) +
    (0.37 * air + 0.74 * low + 0.41 * fuzz) * exp(-6 * t) +
    hit(t, 142, 753, 7.8) * 0.23 * exp(-9 * t))
  render('plasma', 0.41, (t, air, fuzz, low) =>
    (0.54 * air + fuzz * 0.45 + low * 1.2) * exp(-19 * t) +
    hit(t, 135, 503, 39) * exp(-15 * t) + 0.3 * hit(t, 178, 496, 40) * exp(-14 * t))
  render('burst', 2.15, (t, air, fuzz, low, sub) => {
    const cracks = exp(-80 * Math.abs(t - 0.06)) + 0.73 * exp(-57 * Math.abs(t - 0.13)) +
      0.53 * exp(-70 * Math.abs(t - 0.34))
    return (air + fuzz * 1.17) * (0.7 * exp(-t * 19) + 0.49 * cracks) +
      (low * 1.39 + hit(t, 40, 149, 32)) * exp(-5.1 * t) + sub * exp(-2.44 * t)
  })
  render('step', 0.89, (t, air, fuzz, low, sub) => {
    const weight = (0.98 * hit(t, 45, 82, 48) + 0.93 * sub + 0.72 * low) * exp(-11 * t)
    const clamp = (0.67 * fuzz + 0.23 * air + 0.29 * note(t, 421)) * exp(-39 * t)
    const retract = t > 0.074 ? (0.33 * fuzz + 0.16 * air + 0.13 * note(t, 597)) * exp(-17 * (t - 0.074)) : 0
    return weight + clamp + retract + 0.16 * note(t, 157) * exp(-13 * t)
  })
  render('impact', 0.35, (t, air, fuzz, low) =>
    (air * 0.44 + fuzz * 0.9 + low * 1.2) * exp(-t * 37) +
    (note(t, 753) * 0.3 + note(t, 1378) * 0.26 + note(t, 2515) * 0.16) * exp(-24 * t))
  render('damage', 0.69, (t, air, fuzz, low, sub) =>
    (fuzz * 1.27 + air + low) * exp(-40 * t) + sub * exp(-7.9 * t) +
    (note(t, 83) + 0.33 * note(t, 338) + 0.24 * note(t, 476)) * exp(-11 * t))
  render('boost', 1.19, (t, air, fuzz, low, sub) =>
    (hit(t, 43, 136, 16) + 1.14 * sub) * exp(-5.5 * t) +
    (0.79 * low + 0.56 * fuzz + 0.2 * air + hit(t, 143, 723, 5) * 0.13) * min(1, t * 16) * exp(-4.5 * t))
  render('clamp', 1.62, (t, air, fuzz, low, sub) =>
    (fuzz + low + 0.42 * air + 0.51 * note(t, 147)) * exp(-14 * t) +
    (0.72 * sub + 0.52 * low) * exp(-3.5 * t) + 0.14 * air * min(1, t * 4) * exp(-3 * t))
  render('valve', 0.85, (t, air, fuzz, low) =>
    (air * 0.32 + fuzz * 0.62 + low * 0.41) * min(1, 40 * t) * exp(-5.6 * t) +
    0.24 * hit(t, 255, 877, 7) * exp(-9 * t))

  // Layered machinery with independent rates. The lowest voice is tuned to D.
  render('turbine', 2.8, (t, air, fuzz, low, sub) =>
    0.4 * sub + 0.17 * low + 0.027 * air + 0.088 * fuzz +
    note(t, 36.71) * 0.35 + 0.14 * note(t, 73.42) + 0.08 * note(t, 111.24), true)
  render('hydraulic', 1.9, (t, air, fuzz, low) =>
    (0.09 * air + 0.25 * low + 0.26 * fuzz) * (0.72 + 0.28 * note(t, 29)) +
    0.15 * note(t, 69) + 0.081 * note(t, 271) + 0.032 * note(t, 478), true)
  render('thrust', 2.33, (t, air, fuzz, low, sub) =>
    0.42 * sub + 0.51 * low + 0.24 * fuzz + 0.084 * air + 0.11 * note(t, 85), true)
  render('spin', 1.52, (t, air, fuzz, low) =>
    (0.17 * air + low * 0.17 + fuzz * 0.31) * (0.73 + 0.27 * note(t, 74)) +
    0.16 * note(t, 149) + 0.057 * note(t, 449), true)

  render('key', 0.16, (t, air) => (note(t, 1046.5) + 0.51 * note(t, 2093) + 0.53 * air) * exp(-56 * t))
  render('ping', 0.4, t => (note(t, 881) + 0.36 * note(t, 1761) + 0.08 * note(t, 2692)) * exp(-14 * t))
  render('alarm', 0.85, (t, air, fuzz) =>
    (note(t, 293.66) + 0.33 * note(t, 587.33) + 0.18 * note(t, 882) + 0.11 * fuzz) *
    min(1, 14 * t) * exp(-4.2 * t))
  render('leviathan', 3.27, (t, air, fuzz, low, sub) => {
    const horn = hit(t, 49, 22, 2.9) + .49*note(t,73.52) + .22*note(t,146.74)
    return (tanh(horn*2.85)*.71 + .31*low + .5*sub + .15*fuzz)*min(t*4,1)*exp(-.96*t)
  })
  render('charge', 1.83, (t, air, fuzz, low) => {
    const f = t/1.83
    const phase = TAU * (89*t + 38*t*t + 24*t*t*t)
    const build = sin(phase) + .38*sin(phase*2.012) + .17*sin(phase*4.022)
    return (build * (.54 + .23*note(t,4 + t*t)) + .25*fuzz + .39*low) *
      min(1,t*4)*(.47+.53*f)
  })
  render('cut', 2.06, (t, air, fuzz, low, sub) => {
    const arc = hit(t,97,662,7.2) + .32*hit(t,293,1394,6.4)
    return ((.61*fuzz + .74*low + .23*air + .27*arc)*(.68+.32*note(t,34)) +
      .67*sub + .15*note(t,48.9)) * exp(-max(0,t-1.38)*5.2)
  })
  render('strings', 1.45, (t, air, fuzz) => {
    const bend = .013*note(t,4.6)
    const fundamental = note(t+bend*.0006,146.83)+.59*note(t,147.38)
    const harmonics = .39*note(t,293.61)+.24*note(t,440.35)+.16*note(t,588.1)+.15*note(t,733.5)
    return (fundamental*.42+harmonics+.045*fuzz)*min(1,t*13)*exp(-1.86*t)
  })
  render('hammer', 0.7, (t, air, fuzz, low) =>
    hit(t, 48.9, 173, 46) * 1.32 * exp(-10 * t) +
    (fuzz + low) * exp(-52 * t) + 0.22 * note(t, 97.8) * exp(-18 * t))
  render('metal', 0.95, (t, air, fuzz, low) =>
    (0.63 * air + fuzz + low) * exp(-15 * t) +
    (0.52 * note(t, 211) + 0.16 * note(t, 719) + 0.16 * note(t, 1219)) * exp(-12 * t))
  render('bass', 1.42, (t, air, fuzz) => {
    const body = note(t, 36.71) + 0.56 * note(t, 73.42) + 0.26 * note(t, 109.99)
    const grit = note(t, 147.21) * 0.45 + 0.1 * fuzz + note(t, 220.27) * 0.23
    return (body + grit * exp(-3.3 * t)) * exp(-3.8 * t) * min(1, t * 173)
  })
  render('choir', 5.4, (t, air, fuzz, low) => {
    const core = 0.57 * note(t, 73.42) + 0.34 * note(t, 74.03) + 0.23 * note(t, 146.83)
    const halo = 0.138 * note(t, 219.63) + 0.104 * note(t, 293.66) + 0.079 * note(t, 294.68) + 0.042 * note(t, 442)
    return (core + halo * (0.73 + 0.24 * note(t, 0.93)) + 0.044 * low) *
      min(1, t * 1.45) * min(1, (5.4 - t) * 0.42)
  })
  return sounds
}

export function createAudio() {
  // Buffer generation happens during asset loading. Opening the audio device
  // waits for a user gesture, so the first button press is immediately audible.
  let sounds = typeof AudioBuffer === 'function' ? synthesize() : null
  let ctx, master, sfx, score, level = 0.78
  let beatAt = 0, stepIndex = 0, inCombat = false, idleCue = 0, lowHpAt = 0
  const engines = {}
  function voice(name, gain, pitch = 1, pan = 0, delay = 0, music = false, looping = false) {
    if (!ctx || gain <= 0 && !looping) return
    const a = ctx.createBufferSource()
    const g = ctx.createGain()
    a.buffer = sounds[name].buffer
    a.playbackRate.value = pitch
    a.loop = looping
    if (looping) a.loopEnd = sounds[name].end
    g.gain.value = gain
    a.connect(g)
    const bus = music ? score : sfx
    if (pan) {
      const p = ctx.createStereoPanner()
      p.pan.value = min(1, max(-1, pan))
      g.connect(p).connect(bus)
    } else g.connect(bus)
    a.start(ctx.currentTime + delay)
    if (looping) engines[name] = { rate: a.playbackRate, gain: g.gain }
  }
  function start() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      return
    }
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Context) return
    ctx = new Context({ latencyHint: 'interactive' })
    ctx.resume().catch(() => {})
    sounds ??= synthesize(ctx)
    master = ctx.createGain()
    master.gain.value = level
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -12
    limiter.knee.value = 9
    limiter.ratio.value = 5.8
    limiter.attack.value = 0.002
    limiter.release.value = 0.19
    limiter.connect(master).connect(ctx.destination)
    sfx = ctx.createGain()
    score = ctx.createGain()
    score.gain.value = 0
    score.connect(limiter)
    sfx.connect(limiter)
    // Spatially separated reflections from gantries and exterior walls.
    for (const [delay, pan] of [[0.073, -0.71], [0.112, 0.78]]) {
      const tap = ctx.createDelay()
      tap.delayTime.value = delay
      const damp = ctx.createBiquadFilter()
      damp.type = 'lowpass'
      damp.frequency.value = 1800
      const decay = ctx.createGain()
      decay.gain.value = 0.24
      const p = ctx.createStereoPanner()
      p.pan.value = pan
      sfx.connect(tap).connect(damp).connect(decay)
      decay.connect(tap)
      decay.connect(p).connect(limiter)
    }
    for (const name of ['turbine', 'hydraulic', 'spin', 'thrust']) voice(name, 0, 1, 0, 0, false, true)
    engine('turbine', 0.16, 0.87)
    idleCue = ctx.currentTime + 2
  }
  function volume(v) {
    level = max(0, min(1, v))
    if (ctx) master.gain.setTargetAtTime(level, ctx.currentTime, 0.025)
  }
  function engine(name, gain, speed) {
    const e = engines[name]
    if (e) {
      e.rate.setTargetAtTime(speed, ctx.currentTime, 0.13)
      e.gain.setTargetAtTime(gain, ctx.currentTime, name === 'spin' ? 0.065 : 0.12)
    }
  }
  function idle() {
    if (!ctx) return
    if (inCombat) {
      inCombat = false
      engine('turbine', 0.15, 0.87)
      for (const name of ['hydraulic', 'thrust', 'spin']) engine(name, 0, 0.7)
      score.gain.setTargetAtTime(0, ctx.currentTime, 0.13)
      idleCue = ctx.currentTime + 2
    }
    if (ctx.currentTime >= idleCue) {
      voice('clamp', 0.06, 0.52 + random() * 0.27, rand() * 0.9)
      voice('valve', 0.04, 0.7, rand() * 0.81, 0.78)
      voice('choir', 0.104, 1 + random() * 0.009)
      idleCue = ctx.currentTime + 4 + random() * 5
    }
  }
  function music(state) {
    const boss = state.wave === 3
    const tempo = boss ? 128 : 112
    if (beatAt < ctx.currentTime - 0.2) beatAt = ctx.currentTime
    while (beatAt < ctx.currentTime + 0.19) {
      const delay = max(0, beatAt - ctx.currentTime)
      const i = stepIndex % 16
      const bar = Math.floor(stepIndex / 16) % 8
      const root = (boss ? [0, 0, 1, 0, 3, 1, 0, -2] : [0, 0, -2, -2, 3, 3, 5, -2])[bar]
      const pitch = 2 ** (root / 12)
      if (i === 0) {
        voice('choir', 0.19, pitch, -0.12, delay, true)
        if (boss || bar % 2 === 0) voice('choir', 0.088, pitch * 1.5, 0.43, delay, true)
      }
      if (i === 2 || i === 5 || i === 10 || i === 14) {
        const notes = bar%2 ? [7,3,0,-2] : [0,7,12,10]
        const semis = notes[i===2?0:i===5?1:i===10?2:3]
        voice('strings', boss ? .24 : .185, pitch * 2**(semis/12), i<8?-.35:.35, delay, true)
      }
      if (i === 0 || i === 6 || i === 11 || boss && (i === 4 || i === 14)) {
        voice('hammer', 0.35, boss ? 1.03 : 0.94, 0, delay, true)
      }
      if (i === 0 || i === 3 || i === 6 || i === 10 || i === 12 || boss && i === 14) {
        voice('bass', 0.23, pitch * (i === 3 || i === 12 ? 2 : 1), 0, delay, true)
      }
      if (i === 8 || i === 15 && bar % 2 === 1) voice('metal', 0.19, 0.86, -0.17, delay, true)
      if (i % 4 === 2 || boss && i % 2 === 1) voice('metal', 0.044 + 0.014 * rand(), 2.18, rand() * 0.5, delay, true)
      beatAt += 15 / tempo
      stepIndex++
    }
  }
  function combat(p, state) {
    if (!ctx) return
    if (!inCombat) {
      inCombat = true
      beatAt = ctx.currentTime
      stepIndex = 0
      score.gain.setTargetAtTime(0.83, ctx.currentTime, 0.36)
    }
    const motion = min(1, Math.hypot(p.vel.x, p.vel.z) / 14)
    engine('hydraulic', p.grounded ? motion * 0.092 : 0.01, 0.83 + motion * 0.43)
    engine('turbine', 0.085, 0.91 + motion * 0.21)
    engine('thrust', p.boost ? 0.27 : 0, p.dash > 0 ? 1.48 : 1)
    engine('spin', p.firing ? 0.13 : 0, p.firing ? 1.04 : 0.59)
    if (p.hp < 255 && ctx.currentTime > lowHpAt) {
      voice('alarm', 0.104, 1.37)
      voice('alarm', 0.088, 1.37, 0, 0.16)
      lowHpAt = ctx.currentTime + 2.5
    }
    music(state)
  }
  function ui(kind) {
    if (!ctx) return
    switch (kind) {
      case 'hover': voice('key', 0.084, 1.12); break
      case 'select': voice('key', 0.18, 0.84); voice('impact', 0.1, 0.67); break
      case 'lock': voice('ping', 0.128, 1.32); voice('ping', 0.101, 1.64, 0, 0.068); break
      case 'deploy':
        voice('clamp', 0.49, 0.72, -0.24)
        voice('clamp', 0.39, 0.82, 0.24, 0.27)
        voice('valve', 0.31, 0.63, -0.36, 0.79)
        voice('choir', 0.24, 1)
        voice('choir', 0.15, 1.498, 0.27, 0.38)
        voice('boost', 0.43, 0.61, 0, 1.56)
        break
      case 'alarm':
        voice('alarm', 0.21, 0.75)
        voice('alarm', 0.21, 0.75, 0, 0.35)
        break
      case 'cerberus':
        voice('leviathan',.71,.94)
        voice('clamp',.38,.66,-.41,.38)
        voice('hammer',.64,.71,.21,.84)
        voice('valve',.28,.72,.26,1.33)
        break
      case 'charge': voice('charge',.43); voice('alarm',.18,.78); break
      case 'cut':
        voice('hammer',.64,.79)
        voice('cut',.53)
        voice('metal',.19,.76,.39,1.43)
        break
      case 'victory':
      case 'defeat': {
        const win = kind === 'victory'
        voice('hammer', 0.51, 0.8)
        for (const [i, pitch] of (win ? [1, 1.5, 2, 2.52] : [1, 0.75, 0.595]).entries()) {
          voice('choir', 0.23, pitch, rand() * 0.36, i * 0.24)
          voice('ping', 0.17, pitch * 0.66, 0, i * 0.24)
        }
        break
      }
    }
  }
  return {
    start, volume, ui, idle, combat,
    step: (strength = 1) => voice('step', 0.37 * strength, 0.91 + rand() * 0.061, rand() * 0.08),
    shot: () => voice('cannon', 0.415, 1 + rand() * 0.08, -0.19),
    missile: () => voice('launch', 0.4, 1.02 + rand() * 0.11, 0.23),
    dash: () => voice('boost', 0.53, 1 + rand() * 0.06),
    vent: () => voice('valve', 0.31, 0.93),
    hurt: pan => voice('damage', 0.47, 0.9 + rand() * 0.12, pan),
    hit: () => voice('impact', 0.126, 1.13 + rand() * 0.21, rand() * 0.19),
    hostile: (rocket, gain, pan) => voice(rocket ? 'launch' : 'plasma', gain * 0.35, 0.91 + rand() * 0.13, pan),
    explode: (size = 1, gain = 1, pan = 0) => voice('burst', min(0.84, 0.58 * gain * sqrt(size)), max(0.56, 1.07 / sqrt(size)) + rand() * 0.07, pan),
  }
}
