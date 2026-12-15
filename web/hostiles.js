import * as T from 'three/webgpu'
import { materialReference, mix, normalMap, smoothstep, texture, uv, vec3, vertexColor } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { surfaceAtlas, contactShadow, softMap } from './surfaces.js'

const { PI, atan2, sin, cos, abs, min, max, hypot, exp, sqrt } = Math
const { clamp, damp } = T.MathUtils
const V = T.Vector3
const Y = new V(0, 1, 0)
const sides = [-1, 1]
const chassis = {
  drone:  { hp: 130,  r: 1.68, body: 0,    height: 0,    stride: 0,   turn: 3.8, shadow: 6 },
  turret: { hp: 240,  r: 1.95, body: 1.9,  height: 2.53, stride: 0,   turn: 1.7, shadow: 8 },
  walker: { hp: 440,  r: 2.55, body: 2.2,  height: 4.05, stride: .22, turn: 2.2, shadow: 7 },
  boss:   { hp: 4300, r: 6.65, body: 6,    height: 10.3, stride: .42, turn: .77, shadow: 26 },
}
const ease = x => x * x * (3 - 2 * x)
const ramp = (x, a, b) => ease(clamp((x - a) / (b - a), 0, 1))
const angle = a => atan2(sin(a), cos(a))

// The generator packs the metal/rough pair in a secondary attribute. Values
// above one denote blackbody inserts. This keeps each rigid link at one draw.
function forge(atlas) {
  const material = new T.MeshStandardNodeMaterial()
  const surface = uv(1)
  const heat = surface.x.sub(1).max(0)
  const paint = vertexColor().rgb
  const sand = texture(atlas, uv())
  const dust = texture(atlas, uv().mul(.207))
  const scrapes = sand.g.mul(1.4).add(dust.g.mul(.57)).clamp()
  const wear = materialReference('wear', 'float')
  const flash = materialReference('impact', 'float')
  const power = materialReference('power', 'float')
  const burn = smoothstep(.51, .86, dust.b.add(sand.b.mul(.27))).mul(wear)
  const chips = mix(paint, vec3(.29, .27, .24), scrapes)
  material.colorNode = chips.mul(sand.r.mul(.61).add(dust.b.mul(.47)).add(.37))
    .mul(burn.mul(-.86).add(1))
  material.metalnessNode = mix(surface.x.min(.88), .83, scrapes)
  material.roughnessNode = surface.y.add(sand.r.sub(.51).mul(.33)).add(dust.b.sub(.5).mul(.19))
    .add(burn.mul(.22)).clamp(.12, .96)
  material.normalNode = normalMap(vec3(sand.r.sub(.5).mul(.093).add(.5), sand.b.sub(.5).mul(.086).add(.5), 1))
  material.emissiveNode = paint.mul(heat).mul(power)
    .add(vec3(1, .24, .057).mul(flash).mul(sand.r.add(.32)))
  return material
}

function links(kind, rig, material) {
  const nodes = {}
  rig.traverse(o => {
    const name = o.name.slice(kind.length + 1)
    nodes[name || 'base'] = o
    o.material = material
    o.castShadow = o.receiveShadow = true
    o.userData.rest = o.position.clone()
  })
  return nodes
}

function makeLeg(e, thigh, shin, foot, parity, map) {
  const anchor = thigh.position.clone().add(shin.position).add(foot.position)
  const pole = shin.position.clone()
  const reach = shin.position.clone().add(foot.position).normalize()
  pole.addScaledVector(reach, -pole.dot(reach)).normalize()
  return {
    thigh, shin, foot, pole, parity, anchor,
    top: shin.position.clone().normalize(),
    lower: foot.position.clone().normalize(),
    l1: shin.position.length(), l2: foot.position.length(),
    plant: new V(), origin: new V(), end: new V(), lift: 0,
    shade: contactShadow(e.root, map, e.kind === 'boss' ? 8.5 : 3.5),
  }
}

// Analytic two-link IK. Solve both link rotations in hull coordinates,
// then express each child in the frame of its newly posed parent.
const reach = new V(), bend = new V(), knee = new V(), ankle = new V()
const upperRot = new T.Quaternion(), lowerRot = new T.Quaternion()
function solve(leg, goal, step) {
  const { thigh, shin, foot, l1, l2 } = leg
  reach.subVectors(goal, thigh.position)
  const d = clamp(reach.length(), abs(l1 - l2) + .001, l1 + l2 - .001)
  reach.normalize()
  const side = (l1*l1 + d*d - l2*l2) / (2*d)
  bend.copy(leg.pole).addScaledVector(reach, -leg.pole.dot(reach)).normalize()
  knee.copy(reach).multiplyScalar(side).addScaledVector(bend, sqrt(max(0, l1*l1 - side*side)))
  ankle.copy(reach).multiplyScalar(d).sub(knee)
  upperRot.setFromUnitVectors(leg.top, knee.normalize())
  lowerRot.setFromUnitVectors(leg.lower, ankle.normalize())
  thigh.quaternion.copy(upperRot)
  shin.quaternion.copy(upperRot).invert().multiply(lowerRot)
  foot.quaternion.copy(lowerRot).invert()
  foot.rotateX(step)
}

const rest = new V(), local = new V()
function gait(e, dt, ctx, sink = 0) {
  const { pos, vel, rig, legs, yaw } = e
  const big = e.kind === 'boss'
  const period = chassis[e.kind].stride
  const fall = e.dead
  const pace = min(1, vel.length() / (big ? 4.5 : 4))
  e.stepClock -= dt
  let step = false
  // Plant feet in world space. A pair can lift only after the opposite
  // diagonal lands. Turning in place is enough to trigger a corrective step.
  for (const leg of legs) {
    rest.copy(leg.anchor).applyAxisAngle(Y, yaw).add(pos)
    if (!e.planted) leg.plant.copy(rest)
    if (!fall && e.stepClock <= 0 && e.parity === leg.parity &&
        leg.plant.distanceToSquared(rest) > (big ? .66 : .068)) step = true
  }
  e.planted = true
  if (step) e.stepClock = period
  const swing = clamp(1 - e.stepClock / period, 0, 1)
  const bob = (big ? .22 : .105) * pace * sin(PI*swing)
  rig.position.y = bob - sink + (big ? .06 : .031) * sin(e.age*3.1 + e.seed)
  for (const leg of legs) {
    if (step && e.parity === leg.parity) {
      leg.origin.copy(leg.plant)
      leg.end.copy(leg.anchor).applyAxisAngle(Y, yaw + e.turnRate*period*.61)
        .add(pos).addScaledVector(vel, period*1.34)
      leg.lift = min(1, leg.end.distanceTo(leg.origin) / (big ? 2.4 : 1))
    }
    let arc = 0
    if (leg.lift) {
      arc = sin(PI*swing) * leg.lift
      leg.plant.lerpVectors(leg.origin, leg.end, ease(swing))
      leg.plant.y += arc * (big ? 1.62 : .59)
      if (swing >= 1) {
        leg.lift = 0
        if (!fall && big) {
          rest.copy(leg.plant)
          rest.y = .11
          ctx.fx.dust(rest, 1.17)
        }
      }
    }
    local.subVectors(leg.plant, pos).applyAxisAngle(Y, -yaw)
    leg.shade.position.set(local.x, .027, local.z)
    leg.shade.material.opacity = .72 - .54*arc
    local.y -= rig.position.y
    solve(leg, local, arc*cos(PI*swing)*.27)
  }
  if (step) e.parity *= -1
}

// Steer around the forward half-plane of a blocker. The lateral bias is
// consistent on near-centre approaches, so the unit commits to one side.
function avoid(e, x, z, r, dt) {
  const dx = e.pos.x - x, dz = e.pos.z - z
  const d = hypot(dx, dz)
  const nx = d > .001 ? dx / d : e.side
  const nz = d > .001 ? dz / d : 0
  const inward = min(0, e.vel.x*nx + e.vel.z*nz)
  if (d > r + 4 || (d >= r && inward === 0)) return
  const a = e.vel.z*nx - e.vel.x*nz
  const side = abs(a) < .2 ? e.side : Math.sign(a)
  const past = d < r
  const fraction = past ? 1 : min(1, (1 - (d-r)*.25)*dt*8)
  const impulse = -inward * fraction
  e.vel.x += (nx - nz*side*.66)*impulse
  e.vel.z += (nz + nx*side*.66)*impulse
  if (past) {
    e.pos.x += nx*(r - d)
    e.pos.z += nz*(r - d)
  }
}

const target = new V(), drive = new V()
function advance(e, dt, t, ctx, list) {
  const { pos, vel, spec, seed, kind } = e
  const big = kind === 'boss', flying = kind === 'drone'
  target.subVectors(e.sweep?.point || ctx.player, pos)
  const range = max(.01, hypot(target.x, target.z))
  e.range = range
  const yawGoal = atan2(target.x, target.z)
  const error = angle(yawGoal - e.yaw)
  const rate = spec.turn * (e.phase === 2 ? 1.38 : 1)
  const correction = clamp(error, -rate*dt, rate*dt)
  e.turnRate = damp(e.turnRate, correction/max(dt, .001), 8, dt)
  e.yaw = angle(e.yaw + correction)
  e.aimYaw = clamp(angle(error - correction), -.66, .66)
  const sightHeight = e.sweep ? 0 : ctx.player.y + 3.57
  e.aimPitch = clamp(atan2(pos.y + spec.height - sightHeight, range), -.86, .85)
  e.root.rotation.y = kind === 'turret' ? 0 : e.yaw
  if (kind === 'turret') return

  const speed = flying ? 10.7 : big ? (e.phase === 1 ? 6.3 : 8.15) : 6.1
  const desired = flying ? 25 : big ? (e.phase === 1 ? 33 : 23) : 24
  const toward = clamp((range - desired) / 13, -.92, 1)
  const lateral = flying ? (.77 + .19*sin(t*1.9 + seed))*cos(e.age*.73 + seed*.15) :
    big ? .34*cos(t*.58) : .68*cos(t*.76 + seed)
  const strafe = lateral * e.side * (1 - .66*max(0,toward))
  const x = target.x / range, z = target.z / range
  drive.set(x*toward + z*strafe, 0, z*toward - x*strafe).clampLength(0, 1)
    .multiplyScalar(e.sweep ? 0 : speed * ramp(e.age, 0, big ? 1.13 : .48))
  vel.lerp(drive, 1 - exp(-(flying ? 4 : big ? 2.7 : 5)*dt))
  const radius = flying ? 1.91 : e.boundRadius
  for (const o of ctx.obstacles) {
    if (o.hp > 0 && o.h+.93 > pos.y) avoid(e, o.x, o.z, radius + o.r, dt)
  }
  for (const unit of list) {
    if (unit === e || unit.dead || abs(unit.center.y - e.center.y) > e.r + unit.r) continue
    avoid(e, unit.pos.x, unit.pos.z, radius + unit.r + .52, dt)
  }
  avoid(e, ctx.player.x, ctx.player.z, big ? 12.5 : 7.2, dt)
  pos.addScaledVector(vel, dt)
  const edge = big ? 8.5 : radius
  pos.x = clamp(pos.x, -58 + edge, 58 - edge)
  pos.z = clamp(pos.z, -72 + edge, 52 - edge)
  if (flying) {
    const altitude = 10.31 + 2.33*sin(t*1.24 + seed) + .64*sin(t*2.8 + seed) + min(3, ctx.player.y*.26)
    pos.y = damp(pos.y, altitude, 4, dt)
  }
}

const recoil = (e,s) => s === 1 ? e.kickR : e.kickL
function pose(e, dt, t, ctx) {
  const { kind, n, rig, aimPitch, aimYaw, seed } = e
  const flinch = e.hit/.14
  const kick = e.kickR + e.kickL
  if (kind === 'drone') {
    const sideSpeed = e.vel.x*cos(e.yaw) - e.vel.z*sin(e.yaw)
    rig.rotation.x = aimPitch*.64 + .065*sin(3*t+seed) - .18*flinch - .08*kick
    rig.rotation.z = -.026*sideSpeed + .077*sin(2*t+seed) - flinch*.19
    for (const i of sides) {
      n['duct'+i].rotation.x = -.18 + e.vel.length()*.032 + i*.045*cos(5*t+seed)
      n['fan'+i].rotation.y += i*dt*42
    }
  } else if (kind === 'turret') {
    n.pivot.rotation.y = e.yaw
    n.pivot.position.y = n.pivot.userData.rest.y - flinch*.094
    for (const i of sides) {
      const gun = n['barrel'+i], k = recoil(e,i)
      gun.position.z = gun.userData.rest.z - k*.43
      gun.rotation.x = aimPitch - k*.086
    }
  } else if (kind === 'walker') {
    gait(e, dt, ctx)
    n.body.rotation.set(aimPitch*.27 - flinch*.11, aimYaw,
      sin(t*3.9 + seed)*.025 - e.turnRate*.052 + flinch*.065)
    n.spinner.rotation.z += dt*(3 + 26*e.kickR + max(0, .47-e.reload)*28)
    for (const i of sides) {
      const arm = n['arm'+i], k = recoil(e,i)
      arm.position.z = arm.userData.rest.z - k*.38
      arm.rotation.x = aimPitch*.73 - k*.14
      arm.rotation.y = -i*min(.26, 2.32/e.range)
    }
  } else {
    const open = e.open
    gait(e, dt, ctx, 1.49*(1-ramp(e.age,0,1.17)))
    n.body.rotation.set(aimPitch*.26 - kick*.039 - flinch*.019, aimYaw, e.turnRate*-.081)
    n.shutter.rotation.z += dt*(.46 + 2.55*open + kick*2.4 + (e.sweep ? 10 : 0))
    for (const i of sides) {
      const k = recoil(e,i)
      n['jaw'+i].rotation.x = -i*(.065 + .42*open + .037*sin(3*t))
      n['cannon'+i].rotation.x = aimPitch*.73 - k*.12
      n['cannon'+i].rotation.y = -i*min(.49, 6.26/e.range)
      n['ram'+i].position.z = -k*1.51
      n['pod'+i].rotation.z = -i*.32*open
      n['pod'+i].rotation.x = -.26*open
      n['cap'+i].rotation.x = -1.93*open
    }
    if (e.exhaust <= 0) {
      e.exhaust = .16 - open*.069
      for (const i of sides) {
        const pos = n.body.localToWorld(new V(i*2.45, 8.74, -4.66))
        ctx.fx.smoke(pos, .84 + open*.62)
      }
    }
  }
}

function center(e) {
  const { kind, n, center, spec } = e
  if (kind === 'boss') n.body.localToWorld(center.set(0, 2.17, 1.57))
  else if (kind === 'walker') n.body.localToWorld(center.set(0, .51, .45))
  else center.set(e.pos.x, e.pos.y + spec.height, e.pos.z)
}

// Flight time lead is capped to leave a dodge window at distance. A dash can
// break a burst because already launched projectiles travel ballistically.
function fire(e, ctx, origin, speed, damage, lead, kind = 'plasma', cross = 0) {
  const travel = min(1.72, origin.distanceTo(ctx.player)/speed)
  const forecast = ctx.vel.clone().clampLength(0, 16).multiplyScalar(travel * lead)
  forecast.y *= .41
  const v = ctx.player.clone().add(forecast).sub(origin)
  v.y += 3.37 + .51*sin(e.age*8.4)
  v.x += cross*cos(e.yaw)
  v.z -= cross*sin(e.yaw)
  ctx.shoot(origin, v.normalize().multiplyScalar(speed), damage, kind)
}

function battery(e, ctx) {
  const { n, kind, phase, round } = e
  const s = round % 2 ? -1 : 1
  const heavy = phase === 2
  let count, interval, cooldown
  if (kind === 'drone') {
    fire(e, ctx, e.rig.localToWorld(new V(0, -.41, 1.86)), 42, 18, .36 + round*.34)
    count = 2
    interval = .33
    cooldown = 2.65 + .34*cos(e.age)
  } else if (kind === 'turret') {
    const point = n['barrel'+s].localToWorld(new V(.01*s, .06, 3.47))
    fire(e, ctx, point, 49, 24, .48 + round*.26)
    count = 2
    interval = .29
    cooldown = 2.84
  } else if (kind === 'walker') {
    const rocket = round === 4
    const arm = n[rocket ? 'arm-1' : 'arm1']
    const pos = arm.localToWorld(new V(0, -.13, rocket ? 3.39 : 3.84))
    if (rocket) fire(e, ctx, pos, 37, 45, .74, 'rocket')
    else fire(e, ctx, pos, 53, 14, .22 + round*.22, 'plasma', (round - 1.5)*.75)
    count = 5
    interval = round === 3 ? .66 : .145
    cooldown = 2.96
  } else {
    const point = n['ram'+s].localToWorld(new V(0, .10, 9.06))
    fire(e, ctx, point, heavy ? 56 : 49, 31, round % 2 ? .80 : .36)
    ctx.fx.smoke(point, .79)
    ctx.fx.flash(point, 1.96, 0xff4422)
    count = heavy ? 7 : 5
    interval = round % 2 ? (heavy ? .53 : .75) : .31
    cooldown = heavy ? 1.62 : 2.18
  }
  if (kind === 'walker' ? round < 4 : s === 1) e.kickR = 1
  else e.kickL = 1
  e.round = (round + 1) % count
  e.reload += e.round === 0 ? cooldown : interval
  e.reload = max(e.reload, .055)
}

// Commit to a visible cut across the deck. The endpoints are fixed at the
// start of the charge, so taking off or changing course can dodge the attack.
function chargeCore(e, ctx) {
  const path = new V(ctx.player.z-e.pos.z, 0, e.pos.x-ctx.player.x).normalize()
  const half = clamp(e.range * .93, 17, 32) * (e.cuts%2 ? -1 : 1)
  const from = ctx.player.clone().setY(.11).addScaledVector(path, -half)
  const to = ctx.player.clone().setY(.11).addScaledVector(path, half)
  e.sweep = { from, to, point:from.clone(), origin:new V(), age:0, hit:false, live:false, tick:0 }
  e.cuts++
  e.reload = 3.96
  e.round = 0
  e.salvo = 4.49
  ctx.notice('CORE SWEEP   /   ASCEND', 2.67)
  ctx.audio.ui('charge')
}
function slice(e,ctx,dt) {
  const s = e.sweep
  const delay = 1.83, duration = 1.45
  s.age += dt
  e.n.body.localToWorld(s.origin.set(0, 2.17, 6.22))
  if (s.age < delay) {
    ctx.fx.charge(s.origin,s.from,s.to,s.age/delay,dt)
    return
  }
  if (!s.live) {
    s.live = true
    ctx.audio.ui('cut')
    ctx.fx.flash(s.origin,4.9,0xff6138)
  }
  const progress = min(1,(s.age-delay)/duration)
  s.point.lerpVectors(s.from,s.to,progress)
  ctx.sweep(e,s.origin,s.point,dt)
  if (progress>=1) {
    e.sweep = null
    ctx.fx.smoke(s.origin,2.41)
  }
}

function siege(e, ctx, dt) {
  e.salvo -= dt
  e.open = damp(e.open, e.phase - 1, 3.8, dt)
  if (e.phase === 1 && e.hp <= e.maxHp * .5) {
    e.phase = 2
    e.salvo = 1.67
    e.reload = 2.11
    e.round = 0
    ctx.fx.flash(e.n.body.localToWorld(new V(0,2.17,6.22)), 4.2, 0xff2914)
  }
  if (e.sweep) { slice(e,ctx,dt); return }
  if (e.salvo > 0) return
  // The first pattern forks a projected intercept on the ground. After
  // overdrive the shoulder hatches deploy and the pattern becomes a cross.
  const cross = e.phase === 2
  if (cross && e.pattern++ % 2 === 0) {
    chargeCore(e,ctx)
    return
  }
  const axis = ctx.vel.clone().setY(0)
  const speed = axis.length()
  if (speed < .1) axis.set(sin(e.yaw), 0, cos(e.yaw))
  axis.normalize()
  const target = ctx.player.clone().setY(0)
  const offset = min(11.7, speed*.84)
  const wing = new V(axis.z,0,-axis.x)
  ctx.blast(target, 6.5, 64, 1.66)
  ctx.blast(target.clone().addScaledVector(axis, max(7.7, offset)), 6.8, 64, 1.98)
  if (cross) {
    ctx.blast(target.clone().addScaledVector(axis, -8.4), 5.7, 64, 1.79)
    for (const i of sides) {
      ctx.blast(target.clone().addScaledVector(wing, i*9.4), 5.7, 64, 2.13)
      const pod = e.n['pod'+i]
      const origin = pod.localToWorld(new V(0, 1.4, 3.22))
      ctx.fx.flash(origin, 1.5, 0xff5429)
      ctx.fx.smoke(origin, 1.12)
      fire(e, ctx, origin, 33, 39, i < 0 ? .56 : .84, 'rocket', i*1.83)
    }
  }
  e.salvo = cross ? 5.76 : 6.43
}

function wreck(e, dt, ctx) {
  const { kind, rig, n } = e
  e.wreck += dt
  const t = e.wreck
  const big = kind === 'boss'
  const sink = ramp(t, 2.19, 3.67)
  e.mat.wear = 1
  e.mat.impact = 1.72*exp(-t*14)
  e.mat.power = big ? .23 + .31*sin(t*19)**2 + ramp(t, 2.8, 3.4)*7 : .042
  if (kind === 'drone') {
    if (e.pos.y > .75) {
      e.vel.y -= 31*dt
      e.pos.addScaledVector(e.vel, dt)
      rig.rotation.x += dt*3.6
      rig.rotation.z += dt*5.1
      if (e.pos.y <= .75) {
        e.pos.y = .75
        ctx.fx.explode(e.pos, .58)
      }
    }
    rig.position.y = -sink*4
  } else if (kind === 'turret') {
    rig.position.y = -sink*4
    n.pivot.rotation.z = e.side*.71*ramp(t,0,.49)
    n.pivot.rotation.y += 2*dt*exp(-t*2)
    for (const s of sides) n['barrel'+s].rotation.x = .53*ramp(t,0,.42)
  } else if (big) {
    const collapse = 2.24*ramp(t, 0, 1.21) + 1.78*ramp(t, 1.32, 2.84)
    gait(e, dt, ctx, collapse)
    n.body.rotation.set(.28*ramp(t, 0, 2.51), e.aimYaw, -.31*ramp(t, .66, 2.17))
    n.shutter.rotation.z += dt*(4 + t*t)
    for (const i of sides) {
      const slide = ramp(t, i > 0 ? .37 : 1.25, i > 0 ? 1.32 : 2.41)
      n['cannon'+i].rotation.x = .57*slide
      n['pod'+i].rotation.z = -i*(.31 + slide*.84)
      n['pod'+i].position.y = n['pod'+i].userData.rest.y - 3.7*slide
      n['pod'+i].position.x = n['pod'+i].userData.rest.x + i*slide*3.51
    }
  } else {
    const slump = ramp(t,.06,.68)
    gait(e, dt, ctx, 1.48*slump)
    n.body.rotation.x = .89*slump
    n.body.rotation.z = e.side*.48*slump
    rig.position.y -= sink*6.12
    n.spinner.rotation.z += dt*21*exp(-3*t)
  }
  center(e)
  if (t > (big ? 3.43 : 3.65)) e.root.visible = false
  if (!big) {
    e.shadow.material.opacity = .6*(1-sink)
    for (const leg of e.legs) leg.shade.material.opacity *= 1-sink
  }
}

export async function createHostiles(scene, atlas = surfaceAtlas()) {
  const { scene: library } = await new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'hostiles.glb')
  library.traverse(o => {
    if (!o.isMesh) return
    const g = o.geometry
    const { uv, uv1 } = g.attributes
    // Keep tangent space on the actual texture coordinates.
    g.setAttribute('uv', uv1)
    g.setAttribute('uv1', uv)
  })
  const common = forge(atlas)
  const map = softMap()
  const list = []
  // Reuse rig, shader, shadow, and geometry resources across retries.
  const pool = new Map()

  function create(kind) {
    const spec = chassis[kind]
    const root = new T.Group()
    const rig = library.getObjectByName(kind).clone()
    const mat = common.clone()
    const n = links(kind, rig, mat)
    root.add(rig)
    const e = {
      kind, spec, root, rig, mat, n, legs: [], shadow: contactShadow(root, map, spec.shadow),
      pos: root.position, center: new V(), vel: new V(), r: spec.r, boundRadius: spec.body, maxHp: spec.hp,
    }
    if (kind === 'boss') {
      for (const id of ['EF', 'EA', 'WF', 'WA']) {
        e.legs.push(makeLeg(e, n['hip'+id], n['knee'+id], n['toe'+id], id === 'EF' || id === 'WA' ? 1 : -1, map))
      }
    } else if (kind === 'walker') {
      for (const i of sides) e.legs.push(makeLeg(e, n['thigh'+i], n['shin'+i], n['foot'+i], i, map))
    }
    return e
  }

  function spawn(kind, x, z) {
    const seed = (list.length*2.39996 + .21) % (2*PI)
    const side = x < 0 ? -1 : 1
    const e = pool.get(kind)?.pop() || create(kind)
    Object.assign(e, {
      age: 0, dead: false, wreck: 0, hp: e.maxHp, hit: 0, phase: 1, open: 0, seed, side,
      yaw: 0, aimPitch: 0, aimYaw: 0, turnRate: 0, stepClock: 0, planted: false, parity: side,
      round: 0, reload: (kind === 'boss' ? 2.29 : 1.49 + .67*(1+sin(seed))), salvo: 3.84,
      kickR: 0, kickL: 0, exhaust: .2, pattern: 0, cuts: 0, sweep: null,
    })
    e.pos.set(x, kind === 'drone' ? 10.31 + 2.33*sin(seed) : 0, z)
    e.vel.set(0, 0, 0)
    e.root.visible = true
    e.root.rotation.set(0,0,0)
    e.shadow.material.opacity = kind === 'drone' ? .29 : .61
    e.shadow.position.y = .019 - e.pos.y
    e.mat.wear = e.mat.impact = 0
    e.mat.power = 1
    for (const node of Object.values(e.n)) {
      node.position.copy(node.userData.rest)
      node.rotation.set(0, 0, 0)
    }
    for (const leg of e.legs) {
      leg.lift = 0
      leg.shade.position.set(leg.anchor.x, .027, leg.anchor.z)
      leg.shade.material.opacity = .72
    }
    list.push(e)
    scene.add(e.root)
    center(e)
    return e
  }

  function update(dt, t, ctx) {
    for (const e of list) {
      if (e.dead) {
        if (e.root.visible) wreck(e, dt, ctx)
        continue
      }
      e.age += dt
      e.exhaust -= dt
      e.kickL *= exp(-dt*9)
      e.kickR *= exp(-dt*9)
      e.reload -= dt
      advance(e, dt, t, ctx, list)
      pose(e, dt, t, ctx)
      e.shadow.position.y = .019 - e.pos.y
      center(e)
      if (e.kind === 'boss') siege(e, ctx, dt)
      // Face before firing, so flanking temporarily interrupts attacks.
      if (e.reload <= 0) {
        const bearing = atan2(ctx.player.x-e.pos.x, ctx.player.z-e.pos.z)
        const tracking = e.yaw + (e.spec.stride ? e.aimYaw : 0)
        if (abs(angle(bearing - tracking)) < .33) battery(e, ctx)
        else e.reload = .09
      }
      const charge = ramp(.51 - e.reload, 0, .51)
      e.mat.power = .86 + .13*cos(5*t + e.seed) + .57*e.open + charge*1.18
      e.mat.wear = 1 - e.hp/e.maxHp
      e.mat.impact = (e.hit/.14)**8 * (e.kind === 'boss' ? .075 : .48)
      e.hit = max(0, e.hit - dt)
    }
  }
  function reset() {
    for (const e of list) {
      scene.remove(e.root)
      if (!pool.has(e.kind)) pool.set(e.kind, [])
      pool.get(e.kind).push(e)
    }
    list.length = 0
  }
  return { list, spawn, update, reset }
}
