// Effects stay in world space. TSL integrates billboards from their launch
// conditions. Only newly emitted particles need host-side work.
import * as T from 'three/webgpu'
import { attribute, atan, cameraViewMatrix, exp, mix, step, texture, uniform, varying, vec2, vec3, vec4 } from 'three/tsl'

const TAU = Math.PI * 2
const rand = (lo, hi) => lo + (hi - lo) * Math.random()
const sat = x => Math.min(1, Math.max(0, x))
const up = new T.Vector3(0, 1, 0)
const zero = new T.Vector3()
const color = new T.Color()
const temp = new T.Object3D()
const V = () => new T.Vector3()

// Make a correlated noise field for the plume density and ragged edges.
// Each octave is interpolated independently so details survive at all scales.
function makeField() {
  let seed = 85162
  const table = Float32Array.from({ length: 4096 }, () => {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0
    return seed / 2147483648
  })
  const sample = (x, y) => table[(x & 63) + ((y & 63) << 6)]
  return function noise(x, y) {
    let field = 0
    for (let weight = 0.62; weight > 0.01; weight *= 0.53) {
      const i = Math.floor(x), j = Math.floor(y)
      let u = x - i, v = y - j
      u *= u * (3 - 2 * u)
      v *= v * (3 - 2 * v)
      const a = sample(i, j) * (1 - u) + sample(i + 1, j) * u
      const b = sample(i, j + 1) * (1 - u) + sample(i + 1, j + 1) * u
      field += weight * (a * (1 - v) + b * v)
      const tx = x * 1.6 + y * 1.27
      y = y * 1.6 - x * 1.27
      x = tx
    }
    return field
  }
}
function fieldTexture(n, pixel) {
  const data = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) {
    const x = ((i % n) + 0.5) * 2 / n - 1
    const y = (Math.floor(i / n) + 0.5) * 2 / n - 1
    const [value, alpha] = pixel(x, y, Math.hypot(x, y))
    const v = Math.round(sat(value) * 255)
    data.set([v, v, v, Math.round(sat(alpha) * 255)], i * 4)
  }
  const tex = new T.DataTexture(data, n, n)
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

function particleBank(scene, time, mode, limit, map, drag) {
  const geometry = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1, 1))
  function stream(name) {
    const field = new T.InstancedBufferAttribute(new Float32Array(4 * limit), 4)
    field.setUsage(T.DynamicDrawUsage)
    geometry.setAttribute(name, field)
    return field
  }
  const birth = stream('originT'), launch = stream('launchVel'), dye = stream('tint'), size = stream('diameters')
  const p = attribute('originT', 'vec4'), v = attribute('launchVel', 'vec4')
  const rgba = attribute('tint', 'vec4'), s = attribute('diameters', 'vec4')
  const age = time.sub(p.w).max(0)
  const fraction = age.mul(v.w).clamp(0, 1)
  const remain = fraction.oneMinus()
  const slowdown = exp(age.mul(-drag))
  const travel = slowdown.oneMinus().div(drag)
  const position = p.xyz.add(v.xyz.mul(travel)).add(vec3(0, age.mul(age).mul(s.w), 0))
  const diameter = mix(s.x, s.y, remain.mul(remain).oneMinus()).mul(step(0.0001, remain))
  const mat = new T.SpriteNodeMaterial({
    transparent: true, depthWrite: false, fog: mode === 'drift',
    blending: mode === 'drift' ? T.NormalBlending : T.AdditiveBlending,
  })
  mat.positionNode = position
  if (mode === 'streak') {
    // Foreshortening and orientation of an incandescent chip seen in the
    // view plane, including its changing direction as gravity takes over.
    const velocity = v.xyz.mul(slowdown).add(vec3(0, age.mul(s.w).mul(2), 0))
    const screen = cameraViewMatrix.mul(vec4(velocity, 0)).xy
    mat.rotationNode = atan(screen.y, screen.x.add(0.00001))
    mat.scaleNode = vec2(screen.length().mul(s.z).add(diameter), diameter).mul(step(0.0001, remain))
  } else {
    mat.rotationNode = s.z.add(age.mul(s.z.sin()))
    mat.scaleNode = vec2(diameter)
  }
  let rgb = rgba.rgb, alpha = rgba.a.mul(remain)
  if (mode === 'fire') {
    // White-hot core cools to amber and then to red embers.
    rgb = rgb.mul(vec3(1, remain.mul(remain), remain.mul(remain).mul(remain)))
  }
  if (mode === 'drift') alpha = alpha.mul(fraction.mul(12).add(0.12).min(1))
  mat.colorNode = texture(map).mul(varying(vec4(rgb, alpha)))
  const mesh = new T.Mesh(geometry, mat)
  mesh.name = 'Particles • ' + mode
  mesh.frustumCulled = false
  mesh.renderOrder = mode === 'drift' ? 20 : 24
  geometry.instanceCount = 0
  scene.add(mesh)
  let slot = 0, expiry = 0, dirtyAt = -1
  return {
    emit(origin, velocity, life, start, end, tint, power, opacity, gravity = 0, angle = rand(0, TAU)) {
      const i = slot
      slot = (slot + 1) % limit
      birth.setXYZW(i, origin.x, origin.y, origin.z, time.value)
      launch.setXYZW(i, velocity.x, velocity.y, velocity.z, 1 / life)
      color.set(tint).multiplyScalar(power)
      dye.setXYZW(i, color.r, color.g, color.b, opacity)
      size.setXYZW(i, start, end, angle, -0.5 * gravity)
      expiry = Math.max(expiry, time.value + life)
      geometry.instanceCount = Math.max(geometry.instanceCount, i + 1)
      if (dirtyAt !== time.value) {
        birth.needsUpdate = launch.needsUpdate = dye.needsUpdate = size.needsUpdate = true
        dirtyAt = time.value
      }
    },
    tick() { if (time.value >= expiry && geometry.instanceCount) this.clear() },
    clear() { slot = expiry = geometry.instanceCount = 0; dirtyAt = -1 },
  }
}

// The few elements that require actual collision response or must line up
// exactly with gameplay are batched into dynamic instanced draws.
function instances(scene, name, geometry, material, capacity, order = 0) {
  const mesh = new T.InstancedMesh(geometry, material, capacity)
  mesh.name = name
  mesh.frustumCulled = false
  mesh.count = 0
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.setColorAt(0, color.set(0xffffff))
  mesh.instanceColor.setUsage(T.DynamicDrawUsage)
  mesh.renderOrder = order
  scene.add(mesh)
  return {
    put(tint, power = 1) {
      if (mesh.count >= capacity) return
      temp.updateMatrix()
      mesh.setMatrixAt(mesh.count, temp.matrix)
      mesh.setColorAt(mesh.count++, color.set(tint).multiplyScalar(power))
      if (mesh.count === 1) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true
    },
    clear() { mesh.count = 0 },
  }
}

export function createFX(scene) {
  const clock = uniform(0)
  const noise = makeField()
  const plume = fieldTexture(192, (x, y, r) => {
    const a = noise(3.2 * x + 4, 3.2 * y)
    const b = noise(5 * x + a * 1.4, 5 * y + a)
    const depth = sat(1.2 - r * 1.72 + a * 0.7 + b * 0.35)
    return [0.63 + 0.4 * b + 0.34 * a + 0.23 * y, depth * sat(5 - r * 5)]
  })
  const glow = fieldTexture(96, (x, y, r) => [1, (Math.exp(-r * r * 32) + 0.19 * Math.exp(-r * 3.8)) * sat((1 - r) * 3)])
  const streak = fieldTexture(64, (x, y, r) => [1, sat(1.3 - r * 1.4) * Math.exp(-y * y * 5)])
  const shock = fieldTexture(256, (x, y, r) => [1, sat(1 - Math.abs(r - 0.94) * 23) ** 2])
  const danger = fieldTexture(256, (x, y, r) => {
    const tick = Math.cos(Math.atan2(y, x) * 24)
    const stripe = (r > 0.78 && r < 0.93 && tick > 0.51) ? 0.54 : 0
    const cross = r < 0.36 && Math.min(Math.abs(x), Math.abs(y)) < 0.012 ? 0.52 : 0
    return [1, r < 0.99 ? 0.087 + stripe + cross + (r > 0.944 ? 0.85 : 0) : 0]
  })
  const scorch = fieldTexture(128, (x, y, r) => {
    const fleck = noise(x * 9, y * 9)
    return [0.42 + fleck * 0.5, sat((0.76 - r + fleck * 0.5) * 1.5) * sat(5 - r * 5)]
  })
  const soot = particleBank(scene, clock, 'drift', 864, plume, 1.5)
  const fire = particleBank(scene, clock, 'fire', 384, plume, 3)
  const flares = particleBank(scene, clock, 'flare', 512, glow, 2)
  const sparks = particleBank(scene, clock, 'streak', 1536, streak, 1.75)
  const banks = [soot, fire, flares, sparks]
  const unlit = map => new T.MeshBasicMaterial({
    map, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false,
  })
  const plate = new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2)
  const circles = instances(scene, 'Overpressure', plate, unlit(shock), 40, 12)
  const warnings = instances(scene, 'Artillery prediction', plate, unlit(danger), 32, 13)
  const burns = instances(scene, 'Carbon residue', plate, new T.MeshBasicMaterial({
    map: scorch, transparent: true, depthWrite: false, opacity: 0.91,
  }), 48, 2)
  const profile = p => new T.LatheGeometry(p.map(([x, y]) => new T.Vector2(x, y)), 8)
  const rods = instances(scene, 'Photon trails', profile([[0, -0.5], [0.72, -0.34], [1, 0.36], [0, 0.5]]), unlit(null), 360, 23)
  const casings = instances(scene, 'Guided missiles', profile([
    [0, -0.49], [0.095, -0.49], [0.14, -0.36], [0.118, -0.29], [0.118, 0.28], [0.105, 0.34], [0.01, 0.52],
  ]), new T.MeshStandardMaterial({ metalness: 0.67, roughness: 0.31 }), 64)
  const shard = new T.Shape()
  shard.moveTo(-0.53, -0.28)
  shard.lineTo(0.29, -0.26)
  shard.lineTo(0.5, -0.12)
  shard.lineTo(0.43, 0.24)
  shard.lineTo(-0.24, 0.33)
  shard.lineTo(-0.32, 0.16)
  shard.lineTo(-0.53, 0.23)
  shard.closePath()
  const scrap = instances(scene, 'Plating fragments', new T.ExtrudeGeometry(shard, {
    depth: 0.065, bevelThickness: 0.021, bevelSize: 0.023, bevelSegments: 1,
  }).center(), new T.MeshStandardMaterial({ metalness: 0.72, roughness: 0.42 }), 200)
  const draws = [circles, warnings, burns, rods, casings, scrap]
  const marks = [], chips = [], beams = []
  const muzzleLight = new T.PointLight(0xffb86c, 0, 11, 2)
  const blastLight = new T.PointLight(0xff7828, 0, 32, 2)
  const arcLight = new T.PointLight(0xff280c, 0, 16, 1.95)
  scene.add(muzzleLight, blastLight, arcLight)
  const v = V(), point = V(), delta = V()

  function mark(mode, pos, radius, life, tint) {
    if (mode === 'burn' && marks.length > 46) {
      const i = marks.findIndex(m => m.mode === 'burn')
      if (i !== -1) marks.splice(i, 1)
    }
    const m = { mode, x: pos.x, z: pos.z, radius, age: 0, life, tint }
    marks.push(m)
    return m
  }
  function ring(pos, radius, life = 0.5, tint = 0xffa346) {
    return mark('ring', pos, radius, life, tint)
  }
  function warning(pos, radius, life) {
    return mark('danger', pos, radius, life, 0xff2815)
  }
  function charge(core, from, to, progress, dt) {
    const pulse = .65 + .35 * Math.cos(23 * progress * progress)
    putRod(from, to, .11, 0xff210b, 2 + pulse * 4)
    putRod(core, from, .057, 0xff2205, 1 + progress * 4)
    // Travelling dashes indicate the direction of the sweep.
    for (let i = 0; i < 10; i++) {
      const t = (i + (progress * 4) % 1) / 10
      point.lerpVectors(from, to, t)
      v.lerpVectors(from, to, Math.min(t + .05, 1))
      putRod(point, v, .25, 0xff9129, 4)
    }
    arcLight.position.copy(core)
    arcLight.intensity = 125 + 540 * progress * pulse
    flares.emit(core, zero, .061, 6 + pulse*progress*10, 2, 0xff1f07, 1.9, .84)
    for (let i = 0, n = Math.floor(dt*183 + Math.random()); i < n; i++) {
      v.randomDirection().multiplyScalar(rand(2.4, 7.4))
      point.copy(core).add(v)
      v.multiplyScalar(-4.5)
      sparks.emit(point, v, .282, .095, .06, 0xff6c16, 7, 1, 0, .082)
    }
  }
  function lance(core, end, dt) {
    arcLight.position.copy(end)
    arcLight.position.y += 1.38
    arcLight.intensity = 940
    putRod(core,end,.22,0xfff2ae,10)
    putRod(core,end,.46,0xff2b06,5.5)
    putRod(core,end,.83,0xff1104,.76)
    flares.emit(end,zero,.1,7,11,0xff440b,5,.69)
    for(let i=0,n=Math.floor(dt*91+Math.random());i<n;i++){
      point.copy(end)
      point.y += rand(.05,.45)
      v.set(rand(-3,3),rand(2,7),rand(-2,2))
      fire.emit(point,v,rand(.46,1),2.24,.44,0xff6219,4,.85)
    }
  }
  function putRod(a, b, width, tint, intensity) {
    delta.subVectors(b, a)
    const len = delta.length()
    if (len < 0.0001) return
    temp.position.copy(a).lerp(b, 0.5)
    temp.quaternion.setFromUnitVectors(up, delta.divideScalar(len))
    temp.scale.set(width, len, width)
    rods.put(tint, intensity)
  }
  function beam(a, b, width, tint, strength, life) {
    if (beams.length >= 260) beams.shift()
    beams.push({ a: a.clone(), b: b.clone(), width, tint, strength, life, age: 0 })
    putRod(a, b, width, tint, strength)
  }
  function flash(pos, scale = 1, tint = 0xffa044) {
    flares.emit(pos, zero, 0.135, scale * 5.8, scale * 3, tint, 6, 0.95)
  }
  function smoke(pos, scale = 1) {
    v.set(rand(-0.8, 1.6), rand(1.9, 4.3), rand(-1.4, 1.4))
    soot.emit(pos, v, rand(1.1, 2.1), 0.9 * scale, 4.9 * scale, 0x42454b, 1, 0.63, -0.95)
  }
  function spark(pos, scale = 1) {
    for (let i = 0; i < 8 * scale; i++) {
      v.randomDirection().multiplyScalar(rand(7, 27) * Math.sqrt(scale))
      v.y += 3.6
      sparks.emit(pos, v, rand(0.16, 0.67), rand(0.065, 0.14) * scale, 0.023,
        i % 4 ? 0xff852e : 0xffde91, rand(4, 16), 1, 19, rand(0.035, 0.11))
    }
  }
  function eject(pos, scale) {
    for (let i = 0; i < Math.ceil(8 * scale); i++) {
      if (chips.length >= 200) chips.shift()
      const velocity = V().randomDirection().multiplyScalar(rand(3, 15) * Math.sqrt(scale))
      velocity.y = Math.abs(velocity.y) + rand(1, 8)
      chips.push({
        pos: pos.clone(), velocity, age: 0, life: rand(3, 9),
        size: rand(0.18, 0.9) * scale, yaw: rand(0, TAU), spin: rand(-14, 14),
        tint: [0x45484f, 0x927a6b, 0x282b2d, 0x803520][i % 4],
      })
    }
  }
  function explode(pos, scale = 1) {
    const s = Math.max(0.18, scale)
    if (blastLight.intensity < 720 * s * s) {
      blastLight.position.copy(pos)
      blastLight.position.y += s
      blastLight.intensity = 720 * s * s
    }
    flares.emit(pos, zero, 0.21, 9 * s, 22 * s, 0xff7b29, 5, 0.9)
    flares.emit(pos, zero, 0.18, 5 * s, 8 * s, 0xffefd1, 12, 0.97)
    for (let i = 0; i < 8 + 5 * s; i++) {
      v.randomDirection().multiplyScalar(rand(3, 12.5) * s)
      v.y += 3
      point.copy(pos).addScaledVector(v, 0.028)
      fire.emit(point, v, rand(0.31, 0.8), s, rand(2.5, 5.5) * s, 0xffab4d, rand(3, 9), 0.9, -1.6)
      if (i % 2 === 0) {
        v.multiplyScalar(0.86)
        soot.emit(point, v, rand(1.4, 3.1), s, rand(4, 8) * s, 0x393634, 1, 0.82, -1.8)
      }
    }
    spark(pos, Math.max(0.6, Math.sqrt(s)))
    if (s > 0.58) {
      spark(pos, Math.sqrt(s) * 1.7)
      eject(pos, Math.min(3, s))
    }
    if (pos.y < 4 * s) {
      ring(pos, 6.5 * s, 0.34 + 0.04 * s)
      mark('burn', pos, s * 4.2, 50, 0x1f1c1a)
    }
  }
  function impact(pos, scale = 1) {
    flash(pos, scale * 0.51, 0xffb338)
    spark(pos, scale * 0.82)
    smoke(pos, scale * 0.36)
    if (pos.y < 0.25) mark('burn', pos, scale * 0.74, 14, 0x281e16)
  }
  function cannon(origin, dest) {
    delta.subVectors(dest, origin).normalize()
    point.copy(origin).addScaledVector(delta, 0.47)
    muzzleLight.position.copy(point)
    muzzleLight.intensity = 116
    flares.emit(point, zero, 0.079, 4.5, 1.8, 0xff942f, 6.9, 0.91)
    for (let i = 0; i < 4; i++) {
      v.randomDirection().multiplyScalar(3.9).addScaledVector(delta, rand(8, 16))
      fire.emit(point, v, 0.053, 0.68, 1.3, 0xffc76c, 6, 0.89)
    }
    v.copy(delta).multiplyScalar(6)
    soot.emit(origin, v, 0.6, 0.5, 1.8, 0xaaa9a4, 1, 0.23, -3)
    point.copy(origin).lerp(dest, rand(0.1, 0.4))
    beam(point, dest, 0.056, 0xffc26e, 6.9, 0.058)
    beam(origin, dest, 0.078, 0xff852d, 1.55, 0.071)
  }
  function jet(pos, direction, scale = 1) {
    v.copy(direction).normalize().multiplyScalar(rand(22, 31))
    flares.emit(pos, v, rand(0.066, 0.113), 1.62 * scale, 0.23 * scale, 0x51eaff, 3.8, 0.86)
    v.multiplyScalar(0.64)
    sparks.emit(pos, v, 0.1, 0.52 * scale, 0.033, 0xb6faff, 5, 0.83, 0, 0.1 * scale)
    if (Math.random() < 0.35) {
      v.x += rand(-2, 2)
      v.z += rand(-2, 2)
      soot.emit(pos, v, rand(0.2, 0.55), 0.37 * scale, 1.4 * scale, 0x95bfc8, 1, 0.17)
    }
  }
  function dust(pos, scale = 1) {
    for (let i = 0; i < 10; i++) {
      v.set(Math.sin(i * TAU / 10), rand(0.06, 0.32), Math.cos(i * TAU / 10))
      point.copy(pos).addScaledVector(v, rand(0.4, 1.6) * scale)
      v.multiplyScalar(rand(5, 12) * scale)
      soot.emit(point, v, rand(0.46, 1.2), 0.84 * scale, 4.8 * scale, 0xa2937d, 1, 0.36)
    }
  }

  function projectile(pos, previous, velocity, kind) {
    const friendly = kind === 'missile'
    const tint = friendly ? 0xffc65d : 0xff3121
    v.copy(velocity).normalize()
    if (kind === 'plasma') {
      point.copy(pos).addScaledVector(v, -1.25)
      putRod(pos, point, 0.165, 0xff2a11, 8)
      putRod(pos, point.lerp(pos, 0.64), 0.115, 0xffb657, 12)
      flares.emit(pos, zero, 0.054, 3.35, 1.9, 0xff2913, 3.4, 0.91)
      return
    }
    temp.position.copy(pos)
    temp.quaternion.setFromUnitVectors(up, v)
    temp.scale.setScalar(friendly ? 1.1 : 1.48)
    casings.put(friendly ? 0xd8ccb2 : 0x8d3f39)
    point.copy(pos).addScaledVector(v, -0.6)
    flares.emit(point, zero, 0.075, friendly ? 1.83 : 3.5, 0.82, tint, 6, 0.8)
    beam(previous, pos, friendly ? 0.071 : 0.12, tint, 4, 0.125)
    // Subdivide by distance, not frame count, to keep contrails continuous.
    const n = Math.ceil(previous.distanceTo(pos) / 0.7)
    for (let i = 0; i < n; i++) {
      point.copy(previous).lerp(pos, (i + 0.5) / n).addScaledVector(v, -0.62)
      soot.emit(point, zero, rand(0.49, 0.94), 0.42, rand(1.2, 2.2), friendly ? 0xd0d0ca : 0x6d6561, 1, 0.54, -1.3)
    }
  }
  function update(dt) {
    clock.value += dt
    muzzleLight.intensity *= Math.exp(-37 * dt)
    blastLight.intensity *= Math.exp(-8.3 * dt)
    arcLight.intensity *= Math.exp(-14 * dt)
    for (const bank of banks) bank.tick()
    for (const draw of draws) draw.clear()
    for (let i = beams.length - 1; i >= 0; i--) {
      const b = beams[i]
      b.age += dt
      if (b.age >= b.life) { beams.splice(i, 1); continue }
      const fade = 1 - b.age / b.life
      putRod(b.a, b.b, b.width * Math.sqrt(fade), b.tint, b.strength * fade)
    }
    for (let i = chips.length - 1; i >= 0; i--) {
      const c = chips[i]
      c.age += dt
      if (c.age > c.life) { chips.splice(i, 1); continue }
      c.velocity.y -= 26 * dt
      c.pos.addScaledVector(c.velocity, dt)
      if (c.pos.y < 0.06) {
        c.pos.y = 0.06
        c.velocity.y *= -0.48
        c.velocity.multiplyScalar(0.7)
        c.spin *= 0.72
      }
      temp.position.copy(c.pos)
      c.yaw += c.spin * dt
      temp.rotation.set(Math.PI * 0.5 + Math.min(1, c.pos.y) * Math.sin(c.yaw), c.yaw * sat(c.pos.y), c.yaw)
      temp.scale.setScalar(c.size * sat((c.life - c.age) * 2))
      scrap.put(c.tint)
    }
    temp.rotation.set(0, 0, 0)
    for (let i = marks.length - 1; i >= 0; i--) {
      const m = marks[i]
      m.age += dt
      if (m.age >= m.life) { marks.splice(i, 1); continue }
      const f = 1 - m.age / m.life
      temp.position.set(m.x, m.mode === 'burn' ? 0.028 : 0.082, m.z)
      if (m.mode === 'burn') {
        temp.scale.setScalar(m.radius * Math.min(1, f * 8))
        burns.put(m.tint)
      } else if (m.mode === 'ring') {
        temp.scale.setScalar(m.radius * (1 - f ** 3))
        circles.put(m.tint, 1.65 * f * f)
      } else {
        temp.scale.setScalar(m.radius)
        warnings.put(m.tint, 2 + Math.sin(m.age * 17) * 0.58)
        temp.scale.setScalar(m.radius * f)
        circles.put(0xff922d, 2.4)
      }
    }
  }
  function reset() {
    for (const bank of banks) bank.clear()
    for (const draw of draws) draw.clear()
    marks.length = chips.length = beams.length = 0
    arcLight.intensity = muzzleLight.intensity = blastLight.intensity = 0
    clock.value = 0
  }
  return { update, reset, flash, spark, smoke, explode, impact, cannon, jet, dust, projectile, beam, warning, ring, charge, lance }
}
