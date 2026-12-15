// Run with Node. The stationary actors isolate simulation, collision and
// mission sequencing from browser timing, model loading and AI decisions.
import assert from 'node:assert/strict'
import { Scene, Vector3 } from 'three/webgpu'
import { createCombat } from '../web/combat.js'

const v = (x, y, z) => new Vector3(x, y, z)
const specs = {
  drone: [1.68, 11, 130, 0], turret: [1.95, 2.5, 240, 1.9],
  walker: [2.55, 4, 440, 2.2], boss: [6.65, 10, 4300, 6],
}
let context
const actors = {
  list: [],
  reset() { this.list.length = 0 },
  spawn(kind, x, z) {
    const [r, y, hp, boundRadius] = specs[kind]
    const actor = { kind, pos: v(x, 0, z), center: v(x, y, z), hp, maxHp: hp, r, boundRadius }
    this.list.push(actor)
    return actor
  },
  update(dt, time, ctx) {
    context = ctx
    for (const actor of this.list) actor.phase = actor.hp > actor.maxHp / 2 ? 1 : 2
  },
}
const pump = { x: -30, z: 12, r: 5, h: 6.6, hp: Infinity, object: { visible: true } }
const tank = { x: 40, z: 16, r: 2, h: 4.2, hp: 45, object: { visible: true } }
const world = { obstacles: [pump, tank] }
const { p, state, update, reset, focusPoint } = createCombat(new Scene(), world, actors)
const forward = v(0, 0, -1)
function advance(frames, input = {}, hz = 60) {
  for (let i = 0; i < frames; i++) {
    update(1 / hz, {
      move: v(), forward, aim: v(0, 5, -50),
      muzzle: p.pos.clone().add(v(2, 4.8, -4)),
      launcher: p.pos.clone().add(v(-1, 7.5, -1)),
      ...input,
    })
  }
}
reset()
advance(1)
const aim = v()
focusPoint(aim,v(40,2,34),forward)
assert.equal(aim.z,18,'the center of the camera picks the front of the tank')
focusPoint(aim,v(50,12,34),v(0,-1,0))
assert.equal(aim.y,0,'aim hits the deck')
const core = { sweep: { hit: false, tick: 0 } }
context.sweep(core, v(0,11,15),v(0,.1,44),1/60)
context.sweep(core, v(0,11,15),v(0,.1,44),1/60)
assert.equal(p.hp,888,'one continuous sweep cannot score multiple hits')
advance(1,{jumpPressed:true,jump:true})
advance(70,{jump:true})
core.sweep.hit=false
context.sweep(core, v(0,11,15),v(0,.1,44),1/60)
assert.equal(p.hp,888,'can fly over the core sweep')
reset()
advance(1)
context.shoot(v(0, 4, 40), v(0, 0, 50), 250, 'rocket')
advance(15)
assert.equal(p.hp, 750)
context.shoot(v(0, 4, 40), v(0, 0, 50), 500, 'plasma')
advance(1, { dash: true })
advance(60)
assert.equal(p.hp, 750, 'dash evades a projectile')
assert.ok(44 - p.pos.z > 13 && 44 - p.pos.z < 21)
context.blast(p.pos, 8, 80, 1.3)
advance(90)
assert.equal(p.hp, 670, 'telegraphed blast detonates at the end of its countdown')
context.blast(p.pos, 8, 80, 1.3)
advance(1, { jump: true, jumpPressed: true })
advance(89, { jump: true })
assert.equal(p.hp, 670, 'aerial evasion')
advance(180)
context.shoot(p.pos.clone().add(v(0, 4, -4)), v(0, 0, 80), 800, 'plasma')
advance(15)
assert.equal(state.result, 'defeat')

reset()
assert.equal(p.hp, 1000)
assert.equal(state.result, '')
assert.equal(actors.list.length, 4)
p.pos.set(-30, 0, 24)
advance(120, { move: forward })
assert.ok(p.pos.z > pump.z + pump.r, 'solid cover stops the chassis')
advance(1, { move: forward, jumpPressed: true, jump: true })
advance(63, { move: forward, jump: true })
advance(120)
assert.equal(p.pos.y, pump.h, 'can land on elevated infrastructure')
p.pos.set(tank.x, 0, tank.z + 12)
advance(42, { fire: true, aim: v(tank.x, 2, tank.z) })
assert.equal(tank.hp, 0)
assert.equal(tank.object.visible, false)
reset()
assert.equal(tank.hp, 45)
assert.equal(tank.object.visible, true)
advance(231, { fire: true, aim: v(0, 55, -5) })
assert.equal(p.overheated, true, 'sustained fire forces venting')
advance(150)
assert.equal(p.overheated, false)
assert.equal(p.heat, 0)
advance(1, { missile: true })
assert.equal(state.missileCount, 5)
advance(32, { missile: true })
assert.equal(state.missileCount, 0, 'six missiles per salvo')
assert.ok(p.missileCD > 4)

const times = []
for (const hz of [30, 60, 120, 144]) {
  reset()
  let sawOverdrive = false
  while (!state.result && state.time < 90) {
    const target = actors.list.find(e => !e.dead)
    advance(1, { target, missile: !!target, fire: !!target }, hz)
    if (state.bossPhase === 2) sawOverdrive = true
  }
  assert.ok(sawOverdrive, 'boss enters second phase')
  assert.equal(state.wave, 3)
  assert.equal(state.kills, 10)
  assert.equal(state.result, 'victory')
  times.push(state.time)
}
assert.ok(Math.max(...times) - Math.min(...times) < 1, 'completion time stable across refresh rates')
console.log('Combat checks passed at 30, 60, 120 and 144 Hz.')
