// IRON FRONT | Red River industrial basin
// The Blender library contains the actual steelwork, AO and practical lights.
// Instance by module and by interior/exterior so a closed airlock costs no
// outdoor draws. Only parts that animate or take damage are separate objects.
import * as T from 'three/webgpu'
import { attribute, atan, cameraViewMatrix, mix, smoothstep, texture, uniform, varying, vec2, vec3, vec4 } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { canvasTexture, randomSeries, softMap } from './surfaces.js'

const {PI, sin, cos} = Math
const TAU = 2*PI
const power = (r,g,b) => new T.Color().setRGB(r,g,b)
const place = (mesh,x,y,z,a=0,sx=1,sy=sx,sz=sx) => {
  mesh.position.set(x,y,z)
  mesh.rotation.y=a
  mesh.scale.set(sx,sy,sz)
  return mesh
}

async function loadKit() {
  const base=import.meta.env.BASE_URL
  const loader=new T.TextureLoader()
  const [{scene},color,surface]=await Promise.all([
    new GLTFLoader().loadAsync(base+'foundry.glb'),
    loader.loadAsync(base+'mill-albedo.png'),
    loader.loadAsync(base+'mill-surface.png')
  ])
  color.colorSpace=T.SRGBColorSpace
  for(const tex of [color,surface]) {
    tex.wrapS=tex.wrapT=T.RepeatWrapping
    tex.anisotropy=4
  }
  const steel=new T.MeshStandardMaterial({
    vertexColors:true, map:color, roughnessMap:surface,metalnessMap:surface,
    metalness:.74,roughness:.95,bumpMap:surface,bumpScale:.058
  })
  const lamps=new T.MeshBasicMaterial({vertexColors:true,color:power(4.35,4.35,4.35)})
  const sources={}
  for(const cell of scene.children) {
    sources[cell.name]=cell
    cell.traverse(m=>{
      if(!m.isMesh)return
      m.material=m.material.emissiveIntensity>1?lamps:steel
      m.receiveShadow=m.castShadow=m.material===steel
    })
  }
  function add(parent,name,...pose) {
    const ob=place(sources[name].clone(),...pose)
    parent.add(ob)
    return ob
  }
  function repeat(parent,name,poses,shadow=true) {
    const dummy=new T.Object3D()
    sources[name].traverse(m=>{
      if(!m.isMesh)return
      const instance=new T.InstancedMesh(m.geometry,m.material,poses.length)
      for(let i=0;i<poses.length;i++) {
        place(dummy,...poses[i]).updateMatrix()
        instance.setMatrixAt(i,dummy.matrix)
      }
      instance.name=name
      instance.castShadow=shadow && m.castShadow
      instance.receiveShadow=m.receiveShadow
      parent.add(instance)
    })
  }
  return {add,repeat}
}

// Weathered paint for identification placards. Cut small gaps through stencil
// numerals, then abrade the pigment in one pass so the underlying steel reads.
function sign(w,h,draw) {
  const map=canvasTexture(768,384,(c,width,height)=>{
    const rand=randomSeries(601)
    c.fillStyle='#f1e6cf'
    c.textAlign='center'
    draw(c)
    c.globalCompositeOperation='destination-out'
    for(let i=0;i<3900;i++) {
      c.globalAlpha=.28+rand()*.68
      c.fillRect(rand()*width,rand()*height,1+10*rand()**5,1+rand()*3)
    }
  })
  map.wrapS=map.wrapT=T.ClampToEdgeWrapping
  return new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshStandardMaterial({map,alphaTest:.43,roughness:.72,metalness:.22}))
}
function bigNumber(c) {
  c.font='900 307px Arial, sans-serif'
  c.fillText('07',384,267)
  c.clearRect(291,0,9,300)
  c.fillRect(213,287,344,7)
  c.font='bold 31px monospace'
  c.fillText('L A U N C H   B A Y',384,338)
}
function cargo(c) {
  c.save()
  c.translate(78,63)
  c.transform(1,0,-.41,1,71,0)
  for(let i=0;i<3;i++)c.fillRect(93*i,0,56,166)
  c.restore()
  c.font='900 119px sans-serif'
  c.fillText('T-4',522,165)
  c.fillRect(87,254,565,6)
  c.font='bold 44px monospace'
  c.fillText('N E T   2 5 0 0 0 KG',368,328)
}

function assembleDock(kit,hangar,interior) {
  const cells=[]
  for(const side of [-1,1]) {
    for(let i=0;i<4;i++)cells.push([23*side,0,68.75+11.5*i,-side*PI/2])
    cells.push([17.25*side,0,110,PI])
  }
  kit.repeat(interior,'ServiceCell',cells)
  kit.repeat(interior,'RoofTruss',[68,78,87,96,106].map(z=>[0,24.6,z]))
  kit.add(interior,'IntakeWall',0,0,110,PI)
  const extractor=kit.add(interior,'Extractor',0,10,107.4,PI)
  kit.add(hangar,'DockCeiling',0,0,86)
  const winch=kit.add(interior,'Winch',15.89,23.4,96.05,PI)
  kit.add(interior,'Winch',-14,21.3,75,PI*.5)
  kit.add(hangar,'LaunchApron',0,0,86)
  kit.add(hangar,'Airlock',0,0,62)
  kit.add(hangar,'SiloFrame',0,0,60,PI)
  const shutter=kit.add(hangar,'Shutter',0,0,62)
  const badge=sign(11.7,5.85,bigNumber)
  shutter.add(place(badge,0,9.46,1.085))
  shutter.add(place(badge.clone(),0,9.46,-1.085,PI))
  hangar.add(place(sign(21,10.5,bigNumber),0,28.76,61.44,PI))
  kit.repeat(interior,'PowerFeed',[
    [0,20.8,101.3,.11,.88,.94,.5],
    [0,16.85,103.4,-.095,.86,.43,.32],
    [-16.65,21.5,86,PI*.5,.89,1.24,.23],
    [17.85,19.5,86,PI*.5,.89,.84,.49]
  ],false)
  return (time,open)=>{
    shutter.position.y=open*18.6
    extractor.rotation.z=time*.48
    winch.position.z=96.05+.46*sin(time*.24)
  }
}

function buildCover(kit,exterior) {
  const obstacles=[], placard=sign(1.78,1.08,cargo)
  const shade=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({
    map:softMap(),color:0x050609,opacity:.81,transparent:true,depthWrite:false
  }))
  function add(asset,x,z,a,r,h,hp) {
    const object=kit.add(exterior,asset,x,0,z,a)
    const dark=shade.clone()
    dark.rotation.x=-PI*.5
    dark.position.y=-.008
    dark.scale.set(r*3.23,r*2.54,1)
    object.add(dark)
    if(asset==='Freight') {
      object.add(place(placard.clone(),.04,2.13,2.13))
      object.add(place(placard.clone(),-.04,2.13,-2.13,PI))
    }
    obstacles.push({x,z,r,h,hp,object})
  }
  for(const [x,z,a] of [[-30,12,.17],[35,-12,-.4],[-45,-45,-1],[46,35,-1.47]])
    add('Pump',x,z,a,5,6.6,Infinity)
  for(const [x,z,a] of [[-18,31,-.31],[22,17,.37],[-20,-22,1.04],[19,-43,-.37],[-48,-9,-.53],[47,-56,.81]])
    add('Freight',x,z,a,3.6,3.9,90)
  for(const [x,z] of [[-38,35],[40,16],[-34,-16],[19,-5],[-19,-54],[37,-35]])
    add('FuelCell',x,z,.03*x,2,4.2,45)
  return obstacles
}

function landscape(kit,exterior,smokestacks,ruptures,lamps) {
  const rand=randomSeries(8315)
  const walls=[],mills=[],trunk=[],lines=[],towers=[],piles=[],distant=[]
  for(let i=0;i<8;i++)walls.push([-56+16*i,0,-78])
  for(const s of [-1,1]) {
    const a=-s*PI/2
    for(let i=0;i<9;i++)walls.push([64*s,0,-70+i*16,a])
    for(let i=0;i<2;i++)walls.push([s*(32+16*i),0,58,PI])
    for(let i=0;i<4;i++) {
      const z=-56+32*i
      if(s<0 && i===1 || s>0 && i===2)continue
      mills.push([79.4*s,0,z,a,.98,.7+rand()*.58,1])
    }
    for(let i=0;i<3;i++) {
      const z=-54+i*48
      lamps.push([61.3*s,0,z,a+(rand()-.5)*.7,1,.79+rand()*.36,1])
      trunk.push([66.2*s,11.56,z,a,.95,.86,.82])
    }
    for(const z of [-52,-.5,51]){
      lines.push([66.5*s,34,z,a,2.06,1.28,1.33])
    }
    for(let i=0;i<4;i++)distant.push([139*s,0,-84+41*i,a,.99,.69+rand()*1.79,1.21])
    for(const x of [43,76])mills.push([s*x,0,76,PI,1.13,1.06,1.04])
  }
  lamps.push([-37,0,-74.6,.25],[37,0,-74.6,-.19])
  for(const x of [-46,-14,44])mills.push([x,0,-91,0,1,.76+rand()*.39,1])
  for(let i=0;i<6;i++)distant.push([-101+41*i,0,-147,0,1,.75+rand()*1.21,1])
  trunk.push([-28,18.6,-77,0,1.12,1,1],[30,18.6,-77,0,1.12,1,1])
  lines.push([0,34,-26.25,0,2.66,1,1],[0,34,25.25,0,2.66,1.17,1])
  const pillars=[]
  for(const x of [-66.5,66.5])for(const z of [-77.75,-26.25,25.25,76.75]){
    pillars.push([x,34,z,0])
  }
  kit.repeat(exterior,'Anchor',pillars,false)
  kit.repeat(exterior,'Guideway',[-52,-26,0,26,52].map(x=>[x,33.5,-74.92,0,1.024,1,1]),false)
  const carriage=kit.add(exterior,'Crucible',0,33.5,-74.92)
  towers.push(
    [-57,0,-77,.3,1,.94,1], [1.1,0,-83,.84,1,.61,1],
    [54,0,-82,1.4,1,1.16,1],[72,0,-8,.89,1,.92,1],
    [-68,0,29,-.67,.82,.74,.82],[-101,0,-49,.45,1.27,1.49,1.27],
    [69,0,52,-.15,1,1.24,1],[-49,0,61,.51,.93,1.04,.93]
  )
  // World-space chimney anchor, diameter, and plume height. Wind shears
  // the dark stacks downstream faster than cooling steam rises.
  const cool=[[-75,0,-113,0,1.23,1.37,1.23],[28,0,-122,0,.94,1,.94],
    [109,0,-41,0,1.26,1.14,1.26],[-108,0,21,0,1.1,1.12,1.1],[24,0,126,0,1.1,.95,1.1]]
  const stacks=[[-31,0,-96,0,.84,1,.84],[12,0,-132,0,1.03,.87,1.03],
    [-88,0,-9,0,1.12,.78,1.12],[95,0,22,0,1,.68,1],[-50,0,93,0,1,1.14,1]]
  for(const [x,,z,,sx,sy,sz] of stacks) {
    smokestacks.push([x+5*sx,66.8*sy,z-4*sz,5.1,29,false],[x-4*sx,61*sy,z-sz,4.6,24,false])
  }
  for(const [x,,z,,sx,sy] of cool)smokestacks.push([x,58*sy,z,sx*22,41,true])
  ruptures.push([-58.8,0,-30,PI*.5],[59.3,0,6,-PI*.5],[23,0,-73.4,0],[-45,0,-73.4,0],[-58.6,0,40,PI*.5])
  for(let i=0;i<42;i++) {
    const side=i%2?-1:1
    piles.push([side*(13+40*rand()),0,-70+118*rand(),TAU*rand(),.47+.93*rand()])
  }
  kit.repeat(exterior,'Retainer',walls)
  kit.repeat(exterior,'ArcLamp',lamps)
  kit.repeat(exterior,'Rupture',ruptures)
  kit.repeat(exterior,'Shrapnel',piles,false)
  kit.repeat(exterior,'SupplyLine',trunk)
  kit.repeat(exterior,'PowerFeed',lines,false)
  kit.repeat(exterior,'TurbineMill',mills)
  kit.repeat(exterior,'LuffingCrane',[[-72,0,-20,-.24,1.11,1.34,1.11],[76,0,-66,PI+.19,1.06,1.4,1.06],[-68,0,73,.63,.93,1.32,.93]])
  kit.repeat(exterior,'Condenser',towers,false)
  kit.repeat(exterior,'Cooling',cool,false)
  kit.repeat(exterior,'Flues',stacks,false)
  kit.repeat(exterior,'Horizon',distant,false)
  ridgeline(exterior,rand)
  return time=>{
    carriage.position.x=53.6*sin(.116*time-.51)
    carriage.rotation.z=.024*sin(time*.74)
  }
}

// Fractured basalt ridgeline. Use a few angular octaves across a radial grid
// and leave the expensive near-field material for the playable area.
function ridgeline(parent,rand) {
  const N=768,L=8,positions=[],indices=[],colors=[]
  for(let j=0;j<L;j++)for(let i=0;i<N;i++) {
    const a=TAU*i/N
    const r=167+j*15+rand()*5
    const y=(j/7)**.86*(47+sin(a*7)*17+sin(a*18)*9+cos(a*36)*5+sin(56*a)*4+rand()*5)-9
    positions.push(cos(a)*r,y,sin(a)*r)
    const light=.064+y*.0012+rand()*.041
    colors.push(light*.86,light*.93,light)
    const k=j*N+i, next=j*N+(i+1)%N
    if(j>0)indices.push(k-N,next-N,k, next-N,next,k)
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:.92}))
  mesh.name='Flood basalt'
  parent.add(mesh)
}


// A layered, soft alpha field, generated once and reused by every plume.
function plumeTexture() {
  const n=256,rand=randomSeries(4986)
  const field=new Float32Array(n*n)
  for(let cells=4;cells<=128;cells*=2) {
    const a=Float32Array.from({length:cells*cells},()=>rand()-.5)
    const w=(4/cells)**.52
    for(let y=0;y<n;y++) {
      const u=y*cells/n,i=u|0,t=(u-i)**2*(3-2*(u-i))
      const row=i*cells, row2=(i+1)%cells*cells
      for(let x=0;x<n;x++) {
        const v=x*cells/n,j=v|0,j2=(j+1)%cells,s=(v-j)**2*(3-2*(v-j))
        field[y*n+x]+=w*((a[row+j]*(1-s)+a[row+j2]*s)*(1-t)+(a[row2+j]*(1-s)+a[row2+j2]*s)*t)
      }
    }
  }
  return canvasTexture(n,n,c=>{
    const img=c.createImageData(n,n)
    for(let y=0;y<n;y++)for(let x=0;x<n;x++) {
      const u=x*2/n-1,v=y*2/n-1
      const noise=field[y*n+x],p=4*(x+y*n)
      const edge=Math.max(0,1-Math.hypot(u,v))
      const lum=178+noise*91-v*36
      img.data[p]=img.data[p+1]=img.data[p+2]=lum
      img.data[p+3]=Math.max(0,(edge-.13+noise*.36)*Math.min(1,6*edge)*405)
    }
    c.putImageData(img,0,0)
  },false)
}

// One instanced draw per family. Oscillation, wind shear, spark gravity and
// streak orientation remain entirely on the GPU. No uploads per frame.
function ribbon(group,clock,style,stream,map) {
  const geometry=new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1,1))
  const attr=(name,k)=>{
    const a=new Float32Array(4*stream.length)
    for(let i=0;i<stream.length;i++)a.set(stream[i][k],4*i)
    geometry.setAttribute(name,new T.InstancedBufferAttribute(a,4))
    return attribute(name,'vec4')
  }
  const base=attr('anchor',0),path=attr('transport',1),size=attr('shape',2),ink=attr('pigment',3)
  const smoke=style==='steam'
  const mat=new T.SpriteNodeMaterial({
    transparent:true,depthWrite:false,fog:smoke,
    blending:smoke?T.NormalBlending:T.AdditiveBlending
  })
  const t=clock.mul(path.w).add(base.w).fract()
  let alpha=ink.a
  if(style==='arc') {
    const dy=vec3(0,t.mul(t).mul(size.z),0)
    mat.positionNode=base.xyz.add(path.xyz.mul(t)).sub(dy)
    const v=path.xyz.sub(vec3(0,t.mul(size.z).mul(2),0))
    const screen=cameraViewMatrix.mul(vec4(v,0)).xy
    mat.rotationNode=atan(screen.y,screen.x.add(.001))
    mat.scaleNode=vec2(screen.length().mul(size.y).add(size.x),size.x)
    alpha=alpha.mul(t.oneMinus()).mul(smoothstep(0,.06,t))
  } else if(style==='steam'||style==='fume') {
    const shift=path.xyz.mul(t).add(vec3(t.mul(t).mul(size.w),0,0))
    mat.positionNode=base.xyz.add(shift)
    mat.rotationNode=size.z.add(t.mul(size.z.sin()).mul(1.7))
    mat.scaleNode=vec2(mix(size.x,size.y,t))
    alpha=alpha.mul(smoothstep(0,.13,t)).mul(smoothstep(.38,1,t).oneMinus())
  } else {
    mat.positionNode=base.xyz
    mat.scaleNode=size.xy
    mat.rotationNode=size.z
    alpha=alpha.mul(clock.mul(size.w).add(base.w).sin().mul(path.x).add(1))
  }
  mat.colorNode=texture(map).mul(varying(vec4(ink.rgb,alpha)))
  const mesh=new T.Mesh(geometry,mat)
  mesh.name='Refinery • '+style
  geometry.instanceCount=stream.length
  mesh.renderOrder=smoke?5:8
  mesh.frustumCulled=false
  group.add(mesh)
}

// Crepuscular illumination through a slotted gantry. Skewed beam planes share
// a feathered profile, bright up near the skylight and fading towards the pad.
function shafts(group) {
  const rand=randomSeries(799)
  const slots=Float32Array.from({length:35},()=>rand()**3)
  const map=canvasTexture(256,512,c=>{
    const img=c.createImageData(256,512)
    for(let y=0;y<512;y++)for(let x=0;x<256;x++) {
      const p=4*(x+y*256),u=x/256,v=y/512
      const t=u*(slots.length-1),i=t|0,s=t-i
      const strip=slots[i]*(1-s)+slots[i+1]*s
      img.data[p]=img.data[p+1]=img.data[p+2]=255
      img.data[p+3]=202*sin(u*PI)**2*(.29+.93*strip)*Math.max(0,1-v)**.75
    }
    c.putImageData(img,0,0)
  },false)
  const mat=new T.MeshBasicMaterial({
    map,color:power(.43,.73,1),transparent:true,opacity:.52,
    blending:T.AdditiveBlending,side:T.DoubleSide,depthWrite:false,fog:false
  })
  map.wrapS=map.wrapT=T.ClampToEdgeWrapping
  for(const [x,z,w,shift] of [[14.9,102,5.9,-7],[18.24,90,5.46,-9],[-8,101,6,-6],[5,97,3.3,-9],[-11,72,5.97,7]]) {
    const g=new T.PlaneGeometry(1,1)
    const p=g.attributes.position
    for(let j=0;j<p.count;j++) {
      const top=p.getY(j)>0
      p.setXYZ(j,x+p.getX(j)*w*(top?1:2.21)+(top?0:shift),top?22.2:.1,z-(top?0:3.8))
    }
    const beam=new T.Mesh(g,mat)
    beam.renderOrder=6
    group.add(beam)
  }
}

function atmosphere(interior,exterior,stacks,ruptures,lamps,clock) {
  const rand=randomSeries(19129),map=plumeTexture(),spark=softMap(),halo=softMap(true)
  const ambient=[],mist=[],arc=[],haze=[],embers=[],plumes=[]
  function plume(out,x,y,z,d,h,wind,rgb,a,count=10,pitch=0) {
    for(let i=0;i<count;i++) {
      const yaw=rand()*TAU
      out.push([
        [x+sin(yaw)*d*.14,y,z+cos(yaw)*d*.14,(i+rand())/count],
        [wind*.32+rand()*d*.51,h,(rand()-.5)*d+pitch,(1+rand()*.18)/Math.max(3,Math.abs(h)*.52)],
        [d*(.72+.28*rand()),d*1.38+Math.abs(h)*.81,yaw,wind*.8],
        [...rgb,a*(.51+.49*rand())]
      ])
    }
  }
  function spray(out,x,y,z,n,spread,life=1) {
    for(let i=0;i<n;i++) {
      const angle=rand()*TAU
      const velocity=(.3+rand()*.81)*spread
      const size=.021+rand()*.039
      out.push([
        [x,y,z,rand()],
        [velocity*cos(angle),rand()*.82*spread-.31,velocity*sin(angle),(1+.47*rand())/life],
        [size,.022+rand()*.053,7.95*life*life,0],
        [8+rand()*2,1.82+rand()*3,.22+rand()*.43,.5+rand()*.5]
      ])
    }
  }
  function bloom(out,x,y,z,w,h,rgb,a,variation=.08,hz=2) {
    out.push([[x,y,z,TAU*rand()],[variation,0,0,0],[w,h,0,hz],[...rgb,a]])
  }
  shafts(interior)
  for(const [x,y,z] of [[14.61,11.63,94.8],[-14.3,9.91,74.6],[19.4,4.4,92],[-6.3,8.7,106],[2.51,12.91,96.44]]) {
    spray(arc,x,y,z,64,2.49)
    bloom(ambient,x,y,z,2.2,2.2,[2.17,2.55,3.1],.92,.64,34)
    bloom(ambient,x,y,z,5.39,.23,[.29,.42,.76],.72,.64,34)
    plume(mist,x,y,z,1.29,3.24,2,[.48,.63,.75],.23,6)
  }
  // Low, intermittent purge steam and a warm backlit drift near the cradle.
  for(const side of [-1,1]) {
    for(const z of [78,89,101]) {
      plume(mist,side*12,.1,z,4.23,3.7,side*4.5,[.34,.51,.64],.46,7)
      bloom(ambient,side*19.7,4.6,z,8.8,5.8,[1.4,.43,.07],.54)
    }
    for(const x of [side*9.6,side*17.2]) {
      bloom(ambient,x,10,106.39,7.7,16,[.32,.78,1.11],.66)
      bloom(ambient,x,17.8,106.1,12.3,3.46,[1.4,.52,.13],.67)
    }
  }
  plume(mist,4.4,1.4,100.1,7.51,11.3,4,[.24,.48,.72],.17,7)
  plume(mist,-4,.2,96,6.4,7.23,5.3,[.77,.22,.07],.17,6)
  for(let i=0;i<117;i++) {
    const sz=.019+rand()**3*.089
    arc.push([
      [(rand()-.5)*27,rand()*16,76+rand()*24,rand()],
      [rand()-.39,1.1+rand()*3,rand(),.14+rand()*.13],
      [sz,.046,-.28,0],
      [2.41,.74,.26,.49+rand()*.48]
    ])
  }
  // A few out-of-focus embers drift through the lens plane in front of
  // the launch frame. The lower particles spread into brighter bokeh.
  for(let i=0;i<33;i++) {
    const low=i<11
    const sz=low?.027+rand()**2*.085:.006+rand()**3*.018
    arc.push([
      [low?rand()*2.5-1.85:rand()*5.13-3.86,low?4.91+rand()*.37:6.47+rand(),80.17+rand()*2.31,rand()],
      [.48+rand()*.87,low?-.54:-2.36,.61-rand(),.16+rand()*.21],
      [sz,low?.014:.0165,low?.97:1.14,0],
      [low?3.36:5.25,.73+rand()*.77,.11,.39+rand()*.51]
    ])
  }
  for(const [x,y,z,d,h,pale] of stacks) {
    plume(plumes,x,y,z,d*1.21,h,pale?29:35,pale?[.54,.57,.59]:[.081,.088,.1],.82,pale?11:14)
  }
  // Steam release valves at the base of the mill, lower than the chimney banks.
  for(const [x,y,z,d] of [[-36,10,-65,4],[32,9,-69,6],[-58,9,21,4],[59,8,-40,5],[54,7,36,5],[-48,14,-43,3]]){
    plume(plumes,x,y,z,d,22,14,[.30,.34,.39],.51,12)
  }
  for(const [x,z] of [[-31,-63],[45,31],[39,-45],[-52,27],[29,-5],[-17,4]]){
    plume(plumes,x,.15,z,7.24,1.86,17,[.29,.29,.33],.19,5)
  }
  for(const [x,,z,a] of ruptures) {
    const X=x+2.98*cos(a)+.44*sin(a),Z=z-2.98*sin(a)+.44*cos(a)
    plume(plumes,X,1.24,Z,3.74,17,7.3,[.097,.077,.058],.77,17)
    plume(haze,X,1.2,Z,1.73,3.12,.52,[3.32,.76,.09],.86,8)
    bloom(haze,X,1.3,Z,8.56,8.56,[2.71,.56,.031],.72,.32,11)
    spray(embers,X,1.54,Z,34,5,.69)
  }
  for(const [x,,z,a,,sy] of lamps) {
    bloom(haze,x+sin(a),15*sy,z+cos(a),11.84,8.51,[1.04,.66,.32],.49)
    bloom(haze,x,18.17*sy,z,3.95,3.95,[1.1,.08,.05],.55,.45,6)
  }
  ribbon(interior,clock,'steam',mist,map)
  ribbon(interior,clock,'arc',arc,spark)
  ribbon(interior,clock,'glow',ambient,halo)
  ribbon(exterior,clock,'steam',plumes,map)
  ribbon(exterior,clock,'arc',embers,spark)
  ribbon(exterior,clock,'glow',haze.filter(a=>!a[1][3]),halo)
  ribbon(exterior,clock,'fume',haze.filter(a=>a[1][3]),map)
}


export async function createWorld(scene) {
  const kit=await loadKit()
  const hangar=new T.Group(),interior=new T.Group(),exterior=new T.Group()
  hangar.name='Launch bay 07'
  interior.name='Gantry hardware'
  exterior.name='Refinery district'
  hangar.add(interior)
  scene.add(hangar,exterior)
  const stacks=[],ruptures=[],lamps=[]
  const animateDock=assembleDock(kit,hangar,interior)
  const obstacles=buildCover(kit,exterior)
  const haul=landscape(kit,exterior,stacks,ruptures,lamps)
  const clock=uniform(0)
  atmosphere(interior,exterior,stacks,ruptures,lamps,clock)
  exterior.visible=false
  function update(dt,t,door,mode,pos) {
    clock.value=t
    exterior.visible=door>.001 || mode==='play' || mode==='end' || pos.z<63
    interior.visible=door>.001 || pos.z>62
    haul(t)
    animateDock(t,door)
  }
  return {hangar,exterior,obstacles,update}
}
