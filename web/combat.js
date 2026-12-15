import { Vector3 } from 'three/webgpu'
import { createFX } from './fx.js'
import { createAudio } from './audio.js'

const V = (x, y, z) => new Vector3(x, y, z)
const { min, max, sqrt, exp, hypot, random } = Math
const clamp = (x, a, b) => max(a, min(b, x))
const down = (n, dt) => max(0, n - dt)
const scatter = amount => (2 * random() - 1) * amount
const waves = [
  [['drone', -14, 3], ['drone', 13, -5], ['walker', 1, -8], ['turret', -10, -28]],
  [['walker', -23, -39], ['walker', 21, -31], ['turret', 8, -52], ['drone', -8, -20], ['drone', 28, -9]],
  [['boss', 0, -47]],
]

// Return travel distance to the first intersection. Using finite vertical
// cylinders allows shots above cover and precise collisions while airborne.
function cylinder(o, d, x, z, radius, bottom, top) {
  const u = o.x - x, v = o.z - z
  const a = d.x * d.x + d.z * d.z, c = u * u + v * v - radius * radius
  let near = 0, far = Infinity
  if (a > 1e-8) {
    const b = u * d.x + v * d.z
    const det = b * b - a * c
    if (det < 0) return Infinity
    const root = sqrt(det)
    near = max(near, (-b - root) / a)
    far = (-b + root) / a
  } else if (c > 0) return Infinity
  if (Math.abs(d.y) < 0.00001) {
    if (o.y < bottom || o.y > top) return Infinity
  } else {
    const lo = (bottom - o.y) / d.y, hi = (top - o.y) / d.y
    near = max(near, min(lo, hi))
    far = min(far, max(lo, hi))
  }
  return near <= far ? near : Infinity
}
function sphere(o, d, center, radius) {
  const x = center.x - o.x, y = center.y - o.y, z = center.z - o.z
  const b = d.x * x + d.y * y + d.z * z
  const det = b * b + radius * radius - x * x - y * y - z * z
  if (det < 0 || b + sqrt(det) < 0) return Infinity
  return max(0, b - sqrt(det))
}
function playerState() {
  return {
    hp: 1000, energy: 1, heat: 0, overheated: false, missileCD: 0, firing: false,
    grounded: true, boost: false, dash: 0, dashCD: 0, recoil: 0, hit: 0,
  }
}
function missionState() {
  return {
    wave: 1, waveSize: 0, remaining: 0, time: 0, kills: 0, shake: 0,
    hitMarker: 0, notice: '', result: '', boss: null, bossPhase: 0, bossDeath: 0,
    respite: 0, arrival: 0, missileCount: 0, lastThreat: null, killMarker: 0,
  }
}

export function createCombat(scene, world, hostiles) {
  const fx = createFX(scene), audio = createAudio()
  const p = { pos: V(0, 0, 44), vel: V(), ...playerState() }
  const state = missionState()
  const obstacles = world.obstacles
  const intact = obstacles.map(o => ({ hp: o.hp, visible: o.object.visible }))
  const forward = V(0, 0, -1), dashDir = V(), targetDir = V(), delta = V(), ground = V()
  const coreRay = V(), contact = V()
  const shots = [], strikes = []
  let noticeTime, cooldown, regenWait, airborne, smokeTick, nextBurst
  let volleyTarget, volleyPoint = V(), volleyWait, chainFinal

  function notice(message, duration = 2.3) {
    state.notice = message
    noticeTime = duration
  }
  function pan(pos) {
    const x = pos.x - p.pos.x, z = pos.z - p.pos.z
    return (z * forward.x - x * forward.z) / max(1, hypot(x, z))
  }
  function attenuation(pos) {
    return 1 / (1 + pos.distanceTo(p.pos) * 0.022)
  }
  function shake(amount) {
    state.shake = min(1, max(state.shake, amount))
  }
  function detonate(pos, size) {
    fx.explode(pos, size)
    const gain = attenuation(pos)
    audio.explode(size, gain, pan(pos))
    shake(gain * size * 0.41)
  }
  function spawnWave(index) {
    state.wave = index
    const formation = waves[index - 1]
    state.waveSize = state.remaining = formation.length
    for (const [kind, x, z] of formation) {
      const e = hostiles.spawn(kind, x, kind==='boss' && p.pos.z < -22 ? 26 : z)
      if (index > 1 && kind !== 'drone') {
        fx.dust(e.pos, index === 3 ? 2.5 : 1.3)
        fx.ring(e.pos, index === 3 ? 14 : 5, 0.56)
      }
      if (kind === 'boss') {
        state.boss = e
        state.bossPhase = 1
        state.arrival = 2.4
        e.yaw = Math.atan2(p.pos.x-e.pos.x,p.pos.z-e.pos.z)
        e.reload = 4.39
        e.salvo = 6.24
        p.firing = p.boost = false
        p.dash = p.recoil = 0
        p.vel.set(0,0,0)
        shots.length = strikes.length = 0
        state.missileCount = 0
        shake(0.65)
        audio.ui('cerberus')
        audio.explode(3.2, 0.86)
      }
    }
    if (index === 2) notice('REINFORCEMENTS INBOUND')
    if (index === 3) notice('HEAVY CONTACT')
  }
  function reset() {
    hostiles.reset()
    fx.reset()
    for (const [i, o] of obstacles.entries()) {
      o.hp = intact[i].hp
      o.object.visible = intact[i].visible
    }
    shots.length = strikes.length = 0
    p.pos.set(0, 0, 44)
    p.vel.set(0, 0, 0)
    forward.set(0, 0, -1)
    Object.assign(p, playerState())
    Object.assign(state, missionState())
    noticeTime = cooldown = regenWait = smokeTick = nextBurst = volleyWait = 0
    chainFinal = airborne = false
    volleyTarget = null
    spawnWave(1)
  }

  function separate(x, z, radius) {
    const dx = p.pos.x - x, dz = p.pos.z - z
    const distance = hypot(dx, dz)
    if (distance >= radius) return
    const nx = distance < 0.0001 ? 0 : dx / distance
    const nz = distance < 0.0001 ? 1 : dz / distance
    p.pos.x += nx * (radius - distance)
    p.pos.z += nz * (radius - distance)
    const inward = min(0, nx * p.vel.x + nz * p.vel.z)
    p.vel.x -= nx * inward
    p.vel.z -= nz * inward
  }
  function move(dt, input) {
    forward.set(input.forward.x, 0, input.forward.z).normalize()
    if (forward.lengthSq() < 0.5) forward.set(0, 0, -1)
    p.dashCD = down(p.dashCD, dt)
    regenWait = down(regenWait, dt)
    if (input.dash && p.dashCD === 0 && p.energy >= 0.26) {
      dashDir.copy(input.move.lengthSq() > 0.15 ? input.move : forward).normalize()
      p.dash = 0.3
      p.dashCD = 0.65
      p.energy -= 0.26
      regenWait = 0.55
      audio.dash()
      shake(0.37)
      if (p.grounded) fx.dust(p.pos, 0.97)
    }
    if (input.jumpPressed && p.grounded && p.energy > 0.095) {
      p.vel.y = 14.5
      p.energy -= 0.095
      p.grounded = false
      airborne = true
      audio.dash()
      shake(0.26)
      fx.dust(p.pos, 1.36)
    }
    if (p.energy <= 0) airborne = false
    const flying = input.jump && airborne && !p.grounded
    if (flying) {
      p.energy = max(0, p.energy - dt * 0.186)
      regenWait = 0.38
    } else if (regenWait === 0 && p.grounded) {
      p.energy = min(1, p.energy + dt * 0.29)
    }
    p.boost = !!flying || p.dash > 0
    const speed = input.walk ? 6 : p.grounded ? 13.8 : 16.2
    const steps = Math.ceil(dt / 0.013)
    const h = dt / steps
    for (let i = 0; i < steps; i++) {
      const prevY = p.pos.y
      if (p.dash > 0) {
        const rate = 34 + 26 * Math.min(1, p.dash * 4.1)
        p.vel.x = dashDir.x * rate
        p.vel.z = dashDir.z * rate
        p.dash = down(p.dash, h)
      } else {
        const accel = 1 - exp(-h * (p.grounded ? 14 : 9))
        p.vel.x += (input.move.x * speed - p.vel.x) * accel
        p.vel.z += (input.move.z * speed - p.vel.z) * accel
      }
      if (flying) {
        const rise = min(9, (15 - p.pos.y) * 3.2)
        p.vel.y += (rise - p.vel.y) * (1 - exp(-h * 6))
      } else p.vel.y -= h * 28
      p.pos.addScaledVector(p.vel, h)
      if (p.pos.y > 15) {
        p.pos.y = 15
        p.vel.y = min(0, p.vel.y)
      }
      let floor = 0
      for (const o of obstacles) {
        if (o.hp <= 0) continue
        if (prevY >= o.h - 0.02 && hypot(p.pos.x - o.x, p.pos.z - o.z) < o.r + 0.73) {
          floor = max(floor, o.h)
        } else if (p.pos.y < o.h - 0.02) separate(o.x, o.z, o.r + 1.62)
      }
      for (const e of hostiles.list) {
        if (e.dead || !e.boundRadius || p.pos.y > e.center.y + e.r) continue
        separate(e.pos.x, e.pos.z, e.boundRadius + 1.86)
      }
      p.pos.x = clamp(p.pos.x, -58, 58)
      p.pos.z = clamp(p.pos.z, -72, 52)
      if (p.pos.y <= floor && p.vel.y <= 0) {
        p.pos.y = floor
        if (!p.grounded && p.vel.y < -4) {
          const impact = clamp(-p.vel.y * 0.047, 0.44, 1.37)
          shake(impact * 0.36)
          audio.step(impact * 1.32)
          fx.dust(p.pos, impact)
        }
        p.grounded = true
        airborne = false
        p.vel.y = 0
      } else p.grounded = false
    }
  }

  function hurt(amount, source) {
    if (p.hp <= 0 || state.bossDeath || p.dash > 0.047 || amount <= 0) return
    p.hp = max(0, p.hp - Math.ceil(amount))
    p.hit = 1
    state.lastThreat = source.clone()
    shake(clamp(amount * 0.009, 0.18, 0.92))
    audio.hurt(pan(source))
    if (p.hp === 0) {
      p.firing = p.boost = false
      state.result = 'defeat'
      detonate(V().copy(p.pos).add(V(0, 3.9, 0)), 2.15)
      audio.idle()
    }
  }
  function wound(enemy, damage) {
    if (!enemy || enemy.dead) return
    enemy.hp = max(0, enemy.hp - damage)
    enemy.hit = 0.14
    state.hitMarker = 1
    audio.hit()
    if (enemy.hp > 0) return
    enemy.dead = true
    state.kills++
    state.remaining--
    state.killMarker = 1
    if (enemy.kind === 'boss') {
      state.bossDeath = 0.001
      shots.length = 0
      for (const strike of strikes) strike.marker.life = 0
      strikes.length = 0
      state.missileCount = 0
      state.notice = ''
      detonate(enemy.center, 2.45)
    } else {
      detonate(enemy.center, { drone: 1.1, walker: 1.73, turret: 1.43 }[enemy.kind])
    }
  }
  function damageCover(o, amount) {
    if (!Number.isFinite(o.hp) || o.hp <= 0) return
    o.hp = max(0, o.hp - amount)
    if (o.hp > 0) return
    o.object.visible = false
    const fuel = o.r < 3
    const center = V(o.x, o.h * 0.48, o.z)
    detonate(center, fuel ? 2.14 : 1.65)
    const radius = fuel ? 10 : 6
    for (const e of hostiles.list) {
      if (e.dead) continue
      const dist = max(0, center.distanceTo(e.center) - e.r)
      if (dist < radius) wound(e, Math.ceil((fuel ? 240 : 55) * (1 - dist / radius)))
    }
    const proximity = center.distanceTo(p.pos)
    if (fuel && proximity < radius) hurt(68 * (1 - proximity / radius), center)
  }

  // Shared segment test for tracers and swept missiles. Contacts are sorted
  // implicitly by reducing the reachable segment as nearer hits are found.
  function trace(origin, dir, range, friendly, padding) {
    let distance = range, type = '', object
    if (dir.y < 0 && origin.y / -dir.y < distance) {
      distance = max(0, origin.y / -dir.y)
      type = 'ground'
    }
    for (const o of obstacles) {
      if (o.hp <= 0) continue
      const d = cylinder(origin, dir, o.x, o.z, o.r + padding, 0, o.h + padding)
      if (d < distance) { distance = d; type = 'cover'; object = o }
    }
    if (friendly) {
      for (const e of hostiles.list) {
        if (e.dead) continue
        const d = sphere(origin, dir, e.center, e.r + padding)
        if (d < distance) { distance = d; type = 'enemy'; object = e }
      }
    } else {
      const d = cylinder(origin, dir, p.pos.x, p.pos.z, 2.04 + padding, p.pos.y + 0.17, p.pos.y + 6.97)
      if (d < distance) { distance = d; type = 'player' }
    }
    return { distance, type, object }
  }
  // Converge the offset shoulder camera and firing point on the first surface
  // under the reticle. The second trace from the mech still respects cover.
  function focusPoint(out, origin, direction) {
    const {distance} = trace(origin, direction, 170, true, 0)
    return out.copy(origin).addScaledVector(direction, distance)
  }
  function primary(input) {
    const origin = input.muzzle
    const assisted = input.target && !input.target.dead
    const dest = assisted ? input.target.center : input.aim
    const dir = V().subVectors(dest, origin).normalize()
    if (dir.lengthSq() < 0.01) dir.copy(forward)
    const spread = assisted ? 0.003 : 0.004 + p.heat * 0.005
    dir.x += scatter(spread)
    dir.y += scatter(spread)
    dir.z += scatter(spread)
    dir.normalize()
    const hit = trace(origin, dir, 184, true, 0.15)
    const end = V().copy(origin).addScaledVector(dir, hit.distance)
    fx.cannon(origin, end)
    if (hit.type) fx.impact(end, hit.type === 'enemy' ? 1.23 : 0.88)
    if (hit.type === 'enemy') wound(hit.object, 10)
    if (hit.type === 'cover') damageCover(hit.object, 10)
    shake(0.091)
    audio.shot()
    p.recoil = 1
    p.heat = min(1, p.heat + 0.0198)
    if (p.heat === 1) {
      p.overheated = true
      audio.vent()
      fx.smoke(origin, 0.96)
    }
  }
  function retarget(origin, aim) {
    let choice = null, closest = Infinity
    for (const e of hostiles.list) {
      if (e.dead) continue
      const dist = aim.distanceTo(e.center) + origin.distanceTo(e.center) * 0.32
      if (dist < closest) { closest = dist; choice = e }
    }
    return choice
  }
  function launch(input) {
    const origin = input.launcher.clone()
    if (volleyTarget?.dead) volleyTarget = retarget(origin, volleyTarget.center)
    const aim = volleyTarget ? volleyTarget.center : volleyPoint
    const outward = (state.missileCount % 2 ? -1 : 1) * (11 + state.missileCount * 2.8)
    const velocity = V().subVectors(aim, origin).normalize().multiplyScalar(16)
    velocity.x -= forward.z * outward
    velocity.z += forward.x * outward
    velocity.y += 12 + state.missileCount * 1.84
    shots.push({
      pos: origin, prev: origin.clone(), vel: velocity, kind: 'missile',
      target: volleyTarget, point: aim.clone(), damage: 55, age: 0,
    })
    state.missileCount--
    fx.flash(origin, 0.71)
    fx.smoke(origin, 0.83)
    audio.missile()
    shake(0.14)
  }
  function equipped(dt, input) {
    cooldown = max(-dt, cooldown - dt)
    p.missileCD = down(p.missileCD, dt)
    if (p.overheated || !input.fire || state.bossDeath) {
      p.heat = down(p.heat, dt * (p.overheated ? 0.59 : 0.72))
      if (p.heat === 0) p.overheated = false
      cooldown = max(0, cooldown)
    }
    p.firing = !!input.fire && !p.overheated && !state.bossDeath
    while (p.firing && cooldown <= 0) {
      primary(input)
      cooldown += 1 / 14
      if (p.overheated || state.bossDeath) p.firing = false
    }
    if (input.missile && p.missileCD === 0 && !state.bossDeath) {
      p.missileCD = 5
      state.missileCount = 6
      volleyTarget = input.target || null
      volleyPoint.copy(input.aim)
      volleyWait = 0
    }
    if (state.missileCount) {
      volleyWait -= dt
      while (state.missileCount && volleyWait <= 0) {
        launch(input)
        volleyWait += 0.098
      }
    }
  }
  function shoot(origin, velocity, damage, kind = 'plasma') {
    if (state.bossDeath) return
    shots.push({ pos: origin.clone(), prev: origin.clone(), source: origin.clone(), vel: velocity.clone(), damage, kind, age: 0 })
    fx.flash(origin, kind === 'rocket' ? 1.1 : 0.79, 0xff411c)
    audio.hostile(kind === 'rocket', attenuation(origin), pan(origin))
  }
  function blast(position, radius, damage, delay) {
    if (state.bossDeath) return
    const pos = position.clone()
    pos.y = 0.04
    const marker = fx.warning(pos, radius, delay)
    strikes.push({ pos, radius, damage, delay, marker })
    if (delay > 0.75 && strikes.length === 1) audio.ui('alarm')
  }
  function sweep(e, origin, end, dt) {
    const cast = e.sweep
    coreRay.subVectors(end, origin)
    const range = coreRay.length()
    coreRay.normalize()
    const hit = trace(origin, coreRay, range, false, .46)
    contact.copy(origin).addScaledVector(coreRay, hit.distance)
    if (hit.type === 'player' && !cast.hit) {
      cast.hit = true
      hurt(112, origin)
    }
    if (hit.type === 'cover') damageCover(hit.object, 540 * dt)
    fx.lance(origin, contact, dt)
    if (cast.tick <= 0) {
      cast.tick += .052
      fx.impact(contact, 1.56)
      shake(.15 * attenuation(contact))
    }
    cast.tick -= dt
  }
  const context = { player: p.pos, vel: p.vel, obstacles, shoot, blast, fx, audio, sweep, notice }

  function guide(shot, dt) {
    if (shot.target?.dead) shot.target = retarget(shot.pos, shot.target.center)
    if (shot.target) shot.point.copy(shot.target.center)
    const target = shot.point
    const speed = min(84, 34 + 95 * shot.age)
    if (shot.age > 0.10) {
      const range = target.distanceTo(shot.pos)
      targetDir.subVectors(target, shot.pos).normalize()
      if (shot.age < 0.41 && range > 19) targetDir.y += (0.41 - shot.age) * 0.79
      targetDir.normalize().multiplyScalar(speed)
      shot.vel.lerp(targetDir, range < 6 ? 1 : 1 - exp(-dt * (shot.age > 0.38 ? 15 : 8.6)))
    }
  }
  function impacts(dt) {
    for (let i = strikes.length - 1; i >= 0; i--) {
      const s = strikes[i]
      s.delay -= dt
      if (s.delay > 0) continue
      strikes.splice(i, 1)
      const origin = s.pos.clone()
      origin.y = 47
      fx.beam(origin, s.pos, 0.22, 0xff361a, 8, 0.19)
      detonate(s.pos, clamp(s.radius * 0.25, 1.15, 2.6))
      const distance = p.pos.distanceTo(s.pos)
      if (distance <= s.radius) hurt(s.damage * (1 - 0.3 * distance / s.radius), s.pos)
      for (const o of obstacles) {
        if (o.hp > 0 && hypot(o.x - s.pos.x, o.z - s.pos.z) < s.radius + o.r) damageCover(o, s.damage)
      }
      if (state.bossDeath || state.result) return
    }
    for (let i = shots.length - 1; i >= 0; i--) {
      const shot = shots[i]
      const friendly = shot.kind === 'missile', rocket = shot.kind === 'rocket'
      shot.age += dt
      if (friendly) guide(shot, dt)
      shot.prev.copy(shot.pos)
      const range = shot.vel.length() * dt
      delta.copy(shot.vel).normalize()
      const hit = trace(shot.pos, delta, range, friendly, friendly || rocket ? 0.34 : 0.22)
      const reached = friendly && shot.age > 0.1 && !shot.target && shot.pos.distanceTo(shot.point) < range + 0.44
      shot.pos.addScaledVector(delta, hit.distance)
      const expired = shot.age > (friendly ? 3.6 : 6) || Math.abs(shot.pos.z) > 124 || Math.abs(shot.pos.x) > 103
      if (!hit.type && !expired && !reached) {
        fx.projectile(shot.pos, shot.prev, shot.vel, shot.kind)
        continue
      }
      shots.splice(i, 1)
      if (expired && !hit.type) continue
      if (friendly || rocket) detonate(shot.pos, friendly ? 0.81 : 1.04)
      else fx.impact(shot.pos, 1.24)
      if (hit.type === 'cover') damageCover(hit.object, shot.damage)
      if (hit.type === 'enemy') wound(hit.object, shot.damage)
      if (hit.type === 'player') hurt(shot.damage, shot.source)
      else if (rocket) {
        const distance = shot.pos.distanceTo(p.pos)
        if (distance < 5) hurt(shot.damage * (1 - distance / 5), shot.source)
      }
      if (state.bossDeath) break
    }
  }

  function progress(dt) {
    const boss = state.boss
    if (state.bossDeath) {
      state.bossDeath += dt
      if (state.bossDeath >= 3.4 && !chainFinal) {
        chainFinal = true
        detonate(boss.center, 4.25)
        fx.dust(boss.pos, 3.9)
        fx.ring(boss.pos, 35, 0.95)
        shake(1)
      } else if (state.bossDeath >= nextBurst && !chainFinal) {
        const point = boss.center.clone().add(V(scatter(5.8), scatter(3.38), scatter(4.8)))
        point.y = max(0.4, point.y)
        detonate(point, 0.8 + random() * 1.18)
        nextBurst = state.bossDeath + 0.13 + 0.21 * random()
      }
      if (state.bossDeath >= 4.5) {
        state.result = 'victory'
        audio.idle()
      }
      return
    }
    if (boss && boss.phase === 2 && state.bossPhase !== 2) {
      state.bossPhase = 2
      fx.ring(boss.pos, 20, 0.76, 0xff2920)
      audio.ui('alarm')
      notice('OVERDRIVE DETECTED')
    }
    if (state.remaining || boss) return
    if (state.respite === 0) {
      state.respite = state.wave === 1 ? 3 : 2.75
      p.hp = min(1000, p.hp + 260)
      p.energy = 1
      p.missileCD = min(p.missileCD, state.respite)
      notice(state.wave === 1 ? 'SECTOR CLEAR' : 'WARNING   /   HEAVY SIGNATURE', state.respite - 0.2)
      audio.ui(state.wave === 1 ? 'lock' : 'alarm')
    } else {
      state.respite = down(state.respite, dt)
      if (state.respite === 0) spawnWave(state.wave + 1)
    }
  }
  function update(dt, input) {
    if (state.result || dt <= 0) return
    dt = min(dt, 0.1)
    state.time += dt
    state.shake *= exp(-10.2 * dt)
    state.hitMarker = down(state.hitMarker, dt * 6)
    state.killMarker = down(state.killMarker, dt * 2.7)
    p.recoil = down(p.recoil, dt * 13.7)
    p.hit = down(p.hit, dt * 2.68)
    noticeTime = down(noticeTime, dt)
    if (!noticeTime) state.notice = ''
    fx.update(dt)
    if(state.arrival>0){
      state.arrival=down(state.arrival,dt)
      hostiles.update(dt,state.time,context)
      p.heat=down(p.heat,dt*.78)
      p.missileCD=down(p.missileCD,dt)
      audio.combat(p,state)
      return
    }
    move(dt, input)
    hostiles.update(dt, state.time, context)
    if (state.result) return
    equipped(dt, input)
    impacts(dt)
    if (state.result) return
    smokeTick -= dt
    if (smokeTick <= 0) {
      smokeTick = 0.12
      if (p.hp < 270) {
        ground.copy(p.pos)
        ground.y += 5.6
        fx.smoke(ground, 0.56)
      }
      for (const e of hostiles.list) {
        if (!e.dead && e.hp < e.maxHp * 0.34) {
          fx.smoke(e.center, e.kind === 'boss' ? 1.48 : 0.78)
          if (random() < 0.28) fx.spark(e.center, 0.73)
        }
      }
    }
    progress(dt)
    if (!state.result) audio.combat(p, state)
  }
  function ambient(dt) {
    fx.update(dt)
    audio.idle()
  }
  return { reset, update, ambient, audio, fx, p, state, focusPoint }
}
