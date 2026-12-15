import * as T from 'three/webgpu'
import { attribute, texture, vec3, float, mix, uniform, normalMap, smoothstep, uv } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { canvasTexture, randomSeries, softMap,contactShadow } from './surfaces.js'

const {sin,cos,PI,atan2,min,max}=Math
const V=T.Vector3
const damp=(x,y,k,dt)=>T.MathUtils.damp(x,y,k,dt)
const clamp=T.MathUtils.clamp

// Flatten per-material glTF primitives within each rigid link, retaining the Blender hierarchy.
// pbr.rg is metallic/roughness, b drives luminous inserts and a marks exposed edges.
function alloy(atlas) {
  const mat=new T.MeshStandardNodeMaterial()
  const params=attribute('pbr','vec4')
  const body=attribute('paint','vec3')
  const dirt=texture(atlas)
  const wear=texture(atlas,uv().mul(.394))
  const abrasion=dirt.g.max(wear.g.mul(.68))
  const rim=params.w.mul(dirt.r.mul(1.7).sub(.31).clamp())
  const scuff=abrasion.mul(1.18).add(rim).clamp()
  const hue=uniform(new T.Vector4(0,0,0,0))
  const damage=uniform(0)
  const coat=mix(body,hue.rgb.mul(body.r).mul(1.455),attribute('livery','float').mul(hue.w))
  const chips=mix(coat,vec3(.33,.304,.273),scuff.mul(.94))
  const grime=wear.b.mul(.56).add(dirt.r.mul(.67)).add(.36)
  mat.colorNode=chips.mul(grime)
  mat.aoNode=attribute('shade','float')
  mat.metalnessNode=mix(params.x,.88,scuff)
  mat.roughnessNode=params.y.add(dirt.r.sub(.5).mul(.29)).add(wear.b.sub(.5).mul(.16)).clamp(.12,.89)
  const micro=texture(atlas,uv().mul(1.38))
  mat.normalNode=normalMap(vec3(micro.r.sub(.51).mul(.075).add(.5),dirt.r.sub(.49).mul(.057).add(.5),1))
  mat.emissiveNode=body.mul(params.z).add(vec3(.43,.065,.011).mul(damage))
  mat.userData={hue,damage}
  return mat
}

function bakeLinks(root,material){
  const links={}
  root.traverse(o=>{if(o.isGroup)links[o.name]=o})
  for(const group of Object.values(links)){
    const pieces=group.children.filter(c=>c.isMesh)
    if(!pieces.length)continue
    const geometry=mergeGeometries(pieces.map(({geometry:g,material:m})=>{
      const n=g.attributes.position.count
      const col=new T.BufferAttribute(new Float32Array(n*3),3)
      const pbr=new T.BufferAttribute(new Float32Array(n*4),4)
      const ao=new T.BufferAttribute(new Float32Array(n),1)
      const livery=new T.BufferAttribute(new Float32Array(n),1)
      const c=m.color, isEdge=m.name==='Edge'
      const light=m.name==='Arc'?5:m.name==='Lamp'?4:0
      for(let i=0;i<n;i++){
        const a=g.attributes.color?.getX(i)??1
        const scale=(.6+.4*a)*(isEdge?.54:1)
        col.setXYZ(i,c.r*scale,c.g*scale,c.b*scale)
        pbr.setXYZW(i,m.metalness,m.roughness,light,isEdge?1:0)
        ao.setX(i,a)
        livery.setX(i,/Orange|Vermilion|Lacquer/.test(m.name)?1:0)
      }
      g.deleteAttribute('color')
      return g.setAttribute('paint',col).setAttribute('pbr',pbr).setAttribute('shade',ao).setAttribute('livery',livery)
    }))
    group.remove(...pieces)
    const skin=new T.Mesh(geometry,material)
    skin.castShadow=skin.receiveShadow=true
    group.add(skin)
  }
  return links
}

// Vector-cut identification paint, dotted with missing flecks and thin scoring.
function stencil(parent,origin,x,y,z,w,h,rot,kind){
  const tex=canvasTexture(768,512,c=>{
    const rand=randomSeries(91)
    c.fillStyle='#fff5db'
    if(kind==='07'){
      c.save()
      c.transform(1,0,-.092,1,37,0)
      const draw=pts=>{
        c.beginPath()
        for(const p of pts)c.lineTo(...p)
        c.closePath();c.fill('evenodd')
      }
      draw([[38,76],[97,19],[265,19],[319,76],[319,361],[268,404],[88,404],[38,350],[38,76],[133,101],[133,325],[223,325],[223,101],[133,101]])
      draw([[361,19],[647,19],[647,101],[515,404],[407,404],[544,105],[361,105]])
      c.clearRect(175,0,11,425)
      c.restore()
      c.fillRect(47,435,604,8)
      c.font='bold 35px monospace';c.fillText('VX    /    VANGUARD',54,491)
      for(let i=0;i<25;i++)c.fillRect(480+i*7,463,rand()*6,29)
    } else if(kind==='bars'){
      for(let i=0;i<3;i++){
        c.beginPath();c.moveTo(i*208,496);c.lineTo(i*208+171,16);c.lineTo(i*208+303,16);c.lineTo(i*208+132,496);c.fill()
      }
    }else{
      c.fillStyle='#141618';c.fillRect(0,0,768,512)
      c.fillStyle='#ffbd50'
      for(let i=-2;i<7;i++){
        c.beginPath();c.moveTo(i*155,512);c.lineTo(i*155+194,0);c.lineTo(i*155+278,0);c.lineTo(i*155+84,512);c.fill()
      }
    }
    for(let i=0;i<8000;i++)c.clearRect(rand()*768,rand()*512,.6+rand()**7*12,1+rand()**4*6)
  })
  const plate=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshStandardMaterial({map:tex,transparent:true,opacity:.91,depthWrite:false,roughness:.58,metalness:.33,polygonOffset:true,polygonOffsetFactor:-2}))
  plate.position.set(x,y,z).sub(new V(...origin));plate.rotation.set(...rot)
  parent.add(plate)
  return plate
}

export async function createVanguard(scene,atlas){
  const {scene:root}=await new GLTFLoader().loadAsync(import.meta.env.BASE_URL+'vanguard.glb')
  const mat=alloy(atlas),j=bakeLinks(root,mat)
  scene.add(root)
  const serial=stencil(j.MantleL,[1.95,5.782,0],2.287,6.178,1.169,1.048,.705,[-.023,.091,0],'07')
  function paint(tint){
    const color=new T.Color(tint || 0)
    mat.userData.hue.value.set(color.r,color.g,color.b,tint?1:0)
    serial.material.color.set(color.g>.3?0x242b31:0xffffff)
  }
  stencil(j.MantleR,[-1.95,5.782,0],-2.228,6.162,1.176,.824,.594,[-.023,-.091,0],'bars')
  for(const [s,label] of [[1,'L'],[-1,'R']]){
    stencil(j['Mantle'+label],[s*1.95,5.782,0],s*3.235,6.322,-.081,1,.202,[0,s*PI/2,-s*.11,'ZXY'],'stripe')
  }
  stencil(j.MantleR,[-1.95,5.782,0],-2.326,6.344,-1.185,.585,.363,[0,-PI+.138,0],'07')
  stencil(j.Rack,[-1.733,6.479,-.847],-2.913,7.298,-.591,.91,.433,[0,-PI/2,0],'bars')
  const glint=softMap(true)
  function flare(parent,x,y,z,w,h,color,opacity){
    const s=new T.Sprite(new T.SpriteMaterial({map:glint,color,blending:T.AdditiveBlending,transparent:true,opacity,depthWrite:false,fog:false}))
    s.scale.set(w,h,1);s.position.set(x,y,z);parent.add(s)
    return s
  }
  flare(j.Head,0,.581,1.221,2.45,1.45,0x02cbff,.58)
  flare(j.Head,-.08,.591,1.23,4.9,.09,0x55edff,.97)
  const engines=[j.VectorL,j.VectorR].map(o=>flare(o,0,0,-1.13,1.9,1.9,0x40d8ff,.48))
  const soft=softMap(),shadow=contactShadow(scene,soft,8.2)
  const nozzle=new V(),dir=new V(),endA=new V(),endB=new V()
  const actuators=['L','R'].map(k=>({a:j['Servo'+k],b:j['Rod'+k],foot:j['Boot'+k],contact:contactShadow(scene,soft,2.61)}))
  const muzzle=new V(),launcher=new V()
  let phase=.4, stride=0,front=0,side=0,air=0, spin=0,tilt=0,lean=0,turn=0,heat=0
  // Two-link inverse kinematics. The stance foot moves opposite the chassis;
  // swing feet follow a raised arc. The pelvis absorbs the last few cm of travel.
  function legs(dt,t,s,p){
    const key=s===1?'L':'R'
    const thigh=j['Thigh'+key],shin=j['Shin'+key],boot=j['Boot'+key]
    const a=phase+(s===1?0:PI)
    const step=sin(a)*(.81+.19*sin(a)**2),swing=max(0,-cos(a))
    const reach=1.267*stride
    const cross=-side*step*reach
    const dx=cross*(s*cross<0?.36:.84)+s*.266
    const dz=-front*step*reach-air*(s===1?1.18:.35)+s*(side*.311+.132)
    const lift=.705*stride*swing**1.36+air*(s===1?.38:.803)+p.dash*.69
    const dy=j.Pelvis.position.y-.52-lift
    const l1=1.4359,l2=1.3682,ll=clamp(Math.hypot(dx,dy,dz),.2,l1+l2-.0001)
    const k=Math.acos(clamp((ll*ll-l1*l1-l2*l2)/(2*l1*l2),-1,1))
    const angle=-atan2(dz,dy)-atan2(l2*sin(k),l1+l2*cos(k))
    thigh.rotation.order='ZXY'
    thigh.rotation.set(angle+.253,0,atan2(dx,dy))
    shin.rotation.x=k-.519
    boot.rotation.set(-angle-k+.27*stride*swing+.35*air,.076*s,-thigh.rotation.z)
  }
  function pose(dt,t,p,yaw,pitch,mode,combat){
    const menu=mode==='menu',walk=mode==='play'||mode==='intro'
    const speed=Math.hypot(p.vel.x,p.vel.z)
    const target=walk&&p.grounded&&!p.dash?min(1,speed/4):0
    const old=phase
    phase+=(speed*.60+2.21)*dt*stride
    stride=damp(stride,target,12,dt)
    air=damp(air,p.grounded?0:1,10,dt)
    const delta=Math.atan2(sin(yaw-root.rotation.y),cos(yaw-root.rotation.y))
    turn=damp(turn,clamp(delta,-.45,.45),14,dt)
    root.rotation.y+=delta*(menu?1:1-Math.exp(-dt*14))
    root.position.copy(p.pos)
    const co=cos(root.rotation.y),si=sin(root.rotation.y)
    front=damp(front,(si*p.vel.x+co*p.vel.z)/max(1,speed),9,dt)
    side=damp(side,(co*p.vel.x-si*p.vel.z)/max(1,speed),8,dt)
    const footfall=stride>.49&&Math.floor((phase-PI/2)/PI)!==Math.floor((old-PI/2)/PI)
    if(footfall)combat?.audio.step()
    const bob=sin(phase*2-.46)*stride, run=sin(phase)*stride,boost=p.dash/.3
    j.Pelvis.position.y=3.13-.196*stride-.103*bob-.24*boost-.102*air
    j.Pelvis.position.x=.145*stride*cos(phase)
    j.Pelvis.rotation.y=run*.185+side*.296
    for(const s of [-1,1])legs(dt,t,s,p)
    tilt=damp(tilt,menu?-.056:(.118*front*stride+.192*boost+.051*air+pitch*.41),9,dt)
    lean=damp(lean,-.113*side*stride-boost*side*.217-turn*.24,9,dt)
    const breath=sin(t*1.48)
    j.Torso.position.y=.715+breath*.024-bob*.028
    j.Torso.rotation.set(tilt+breath*.008-p.recoil*.017+p.hit*.046,-run*.224-side*.271+turn*.86+(menu?.04:0),lean+.028*run)
    j.Head.rotation.set(menu?.135+.024*sin(t*.72):pitch*.53-tilt*.28,menu?.245+.055*sin(t*.55):turn*.347-.056*run,menu?-.05:0)
    spin=damp(spin,p.firing?34:0,p.firing?12:3.4,dt)
    heat=damp(heat,p.missileCD>4?.18:0,13,dt)
    j.Rotor.rotation.z+=spin*dt
    j.Rotor.position.z=1.853-.191*p.recoil
    j.Rack.rotation.x=-.112-heat+sin(t*1.8)*.014
    j.Rack.position.z=-.847-heat*.75
    for(const s of [-1,1]){
      const label=s===1?'L':'R'
      const upper=j['Upper'+label],arm=j['Arm'+label],mantle=j['Mantle'+label]
      const recoil=s<0?p.recoil:0
      mantle.rotation.z=s*(.06+.043*run*s+sin(t*1.48)*.014+.13*boost)
      mantle.rotation.x=.011*breath-.056*recoil
      upper.rotation.order='ZXY'
      upper.rotation.z=s*(.093+.063*boost+.029*breath)
      const low=menu||mode==='end'
      upper.rotation.x=s>0?-.206+.362*run+.024*breath+air*.181:(low?-.332+.02*breath:-.138+.072*run-.173*p.firing)+recoil*.083
      arm.rotation.order='YXZ'
      const gun=low?1.316:mode==='intro'?.543:pitch-tilt-upper.rotation.x-(p.firing?.009:-.019)
      arm.rotation.x=s===1?1.302-.161*run+breath*.041-.434*stride-.26*air:gun-recoil*.111
      arm.rotation.y=s===1?-.119:low?.252:.06
      arm.position.z=.03-recoil*.188
      j['Vector'+label].rotation.x=-.08+.174*air+boost*.174
    }
    mat.userData.damage.value=.44*p.hit**3
    shadow.position.set(p.pos.x,p.pos.z>62?.072:.021,p.pos.z)
    shadow.material.opacity=.9/(1+p.pos.y*.36)
    root.updateMatrixWorld(true)
    for(const [index,{a,b,foot,contact}] of actuators.entries()){
      endA.setFromMatrixPosition(a.matrixWorld)
      endB.setFromMatrixPosition(b.matrixWorld)
      const length=endA.distanceTo(endB)
      a.lookAt(endB);b.lookAt(endA)
      b.scale.z=clamp((length-.335)/.973,.28,1.35)
      contact.position.setFromMatrixPosition(foot.matrixWorld)
      const gap=contact.position.y-.52
      contact.position.y=shadow.position.y+.006
      contact.material.opacity=clamp(.94-gap*.88,0,.95)
      if(footfall&&index===(cos(phase)>0?0:1)&&gap<.14&&combat){
        combat.fx.dust(contact.position,.29)
      }
    }
    j.Rotor.localToWorld(muzzle.set(0,0,2.65))
    j.Rack.localToWorld(launcher.set(-.18,.786,1.526))
    engines.forEach(o=>{
      o.material.opacity=p.boost||boost?.94:.23+.083*breath
      if((p.boost||boost||mode==='launch')&&combat){
        o.getWorldPosition(nozzle)
        dir.set(0,p.dash||mode==='launch'?-.14:-1,p.dash||mode==='launch'?-1:-.26).applyQuaternion(root.quaternion)
        combat.fx.jet(nozzle,dir,p.dash?1.4:.9)
      }
    })
  }
  return {root,j,pose,shadow,muzzle,launcher,paint}
}
