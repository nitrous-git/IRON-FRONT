import * as T from 'three/webgpu'
import { pass,mrt,output,velocity,texture,vec2,vec3,vec4,uniform,glslFn,wgslFn,mix,uv,smoothstep,float,positionWorld,cameraPosition,Fn,If,Loop,screenSize,screenCoordinate } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import { traa } from 'three/addons/tsl/display/TRAANode.js'
import { fxaa } from 'three/addons/tsl/display/FXAANode.js'
import { surfaceAtlas,makeApron } from './surfaces.js'

const V=T.Vector3
const sunVector=new V(-43,41,-90).normalize()
const {sin,cos,PI,max}=Math
// An analytic lighting probe. Small over-bright panels give glossy metal long softbox reflections.
// The renderer integrates these lights over microfacet lobes at multiple roughnesses.
function probe(){
  const n=512, data=new Float32Array(n*n*2*4)
  let idx=0
  for(let y=0;y<n;y++)for(let x=0;x<n*2;x++){
    const lat=PI*(y/n-.5),lon=PI*(x/n-1)
    const a=cos(lat)*cos(lon),h=sin(lat),b=cos(lat)*sin(lon)
    const up=.08+max(h,0)*.91
    const soft=h>.53&&Math.abs(a)<.36&&Math.abs(b)<.71?2.1:0
    const side=a<-.4&&h>.03&&h<.53&&Math.abs(b)<.327?2.95:0
    const bars=b>.45&&h>.12&&h<.34&&sin(a*21)>.41?4.15:0
    const rim=a>.4&&h>.22&&h<.88&&Math.abs(b)<.244?6:0
    const key=b<-.48&&h>.48&&Math.abs(a)<.25?2.83:0
    const line=Math.abs(h)<.061&&sin(lon*7)>.7?.65:0
    data[idx++]=up*.57+soft*.65+side+bars*.74+rim+key+line
    data[idx++]=up*.72+soft*.85+side*.88+bars*.89+rim*.34+key*.91+line*.5
    data[idx++]=up+soft+side*.76+bars+rim*.09+key*.86+line*.2
    data[idx++]=1
  }
  const t=new T.DataTexture(data,n*2,n,T.RGBAFormat,T.FloatType)
  t.mapping=T.EquirectangularReflectionMapping
  t.needsUpdate=true
  return t
}

function sky(scene,atlas,clock){
  const dir=positionWorld.sub(cameraPosition).normalize(),h=dir.y.max(0)
  const sun=dir.dot(vec3(sunVector)).max(0)
  const glow=sun.pow(9)
  const color=mix(vec3(.55,.57,.6),vec3(.043,.094,.174),smoothstep(.015,.57,h))
  const p=dir.xz.div(h.add(.1)).mul(.17).add(clock.mul(.00039))
  const cloud=texture(atlas,p).b.mul(.78).add(texture(atlas,p.mul(2.73)).b.mul(.32))
  const albedo=mix(color,vec3(.044,.065,.098),smoothstep(.39,.79,cloud).mul(smoothstep(0,.26,h)))
  const lit=vec3(1,.44,.119).mul(glow.mul(.53).add(sun.pow(105).mul(1.58)).add(smoothstep(.99909,.99945,sun).mul(9)))
  const mat=new T.MeshBasicNodeMaterial({side:T.BackSide,depthWrite:false,fog:false})
  mat.colorNode=albedo.add(lit.mul(cloud.oneMinus().mul(.71).add(.45)))
  const mesh=new T.Mesh(new T.SphereGeometry(385,32,18),mat)
  mesh.renderOrder=-50;mesh.frustumCulled=false
  scene.add(mesh)
  return mesh
}

// Compact fitted film response, with controlled toe and a highlight shoulder.
// Native functions let WGSL and GLSL drivers inline the same grading operations.
const filmWGSL=wgslFn(`
fn ironFilm(hdr: vec3<f32>, p: vec2<f32>, clock: f32) -> vec3<f32> {
  let x = max(vec3<f32>(0.), hdr-0.005);
  let film = (x*(2.30*x+0.11))/(x*(2.14*x+0.59)+0.17);
  let l = dot(film,vec3<f32>(0.24,0.67,0.09));
  let rgb = mix(vec3<f32>(l),film,1.075);
  let grain = fract(52.982 * fract(dot(p*vec2<f32>(1357.,907.)+clock,vec2<f32>(0.06711056,0.00583715))))-0.5;
  return max(vec3<f32>(0.001),rgb*(1.0-0.82*dot(p,p))+vec3<f32>(0.002,0.004,0.006)+grain*(0.006+0.028*l));
}`)
const filmGLSL=glslFn(`
vec3 ironFilm(vec3 hdr, vec2 p, float clock) {
  vec3 x=max(vec3(0.),hdr-0.005);
  vec3 film=(x*(2.30*x+0.11))/(x*(2.14*x+0.59)+0.17);
  float l=dot(film,vec3(.24,.67,.09));
  vec3 rgb=mix(vec3(l),film,1.075);
  float grain=fract(52.982*fract(dot(p*vec2(1357.,907.)+clock,vec2(.06711056,.00583715))))-.5;
  return max(vec3(.001),rgb*(1.-.82*dot(p,p))+vec3(.002,.004,.006)+grain*(.006+.028*l));
}`)

// Integrate a low layer of dust along the camera ray up to the visible surface.
// Light visibility comes from the same orthographic map as the PBR shadow test.
function airlight(camera,shadow,atlas,clock,outdoor){
  const view=uniform(camera.matrixWorld)
  const invProj=uniform(camera.projectionMatrixInverse)
  const origin=uniform(camera.position)
  const lightSpace=uniform(shadow.matrix)
  const occluders=texture(shadow.map.depthTexture)
  const field=texture(atlas)
  const light=vec3(sunVector)
  return Fn(([coord,meters])=>{
    const v=vec4(coord.mul(vec2(2,-2)).add(vec2(-1,1)),1,1)
    const ray=view.mul(vec4(invProj.mul(v).xyz,0)).xyz
    const unit=ray.normalize(),length=meters.mul(ray.length()).min(90)
    const sampleStep=length.div(14)
    const jitter=screenCoordinate.xy.dot(vec2(.06711056,.00583715)).fract().mul(52.982).fract()
    const sum=float(0).toVar()
    const alignment=unit.dot(light).max(0)
    const scatter=vec3(1,.58,.26).mul(alignment.pow(8).mul(.091).add(.020))
    const march=unit.mul(sampleStep)
    const offset=origin.add(march.mul(jitter))
    Loop(14,({i})=>{
      const p=offset.add(march.mul(float(i)))
      const q=lightSpace.mul(vec4(p,1))
      const z=camera.coordinateSystem===T.WebGPUCoordinateSystem?q.z.mul(2).sub(1):q.z
      const lit=occluders.sample(vec2(q.x,q.y.oneMinus())).compare(z.sub(.00035))
      const bound=smoothstep(.38,.499,q.xy.sub(.5).abs().max(0).x.max(q.y.sub(.5).abs())).oneMinus()
      const density=field.sample(p.xz.mul(.018).add(p.y.mul(.009)).sub(clock.mul(.003))).level(4).b
      const altitude=p.y.max(0).mul(-.061).exp()
      sum.addAssign(lit.mul(bound).mul(altitude).mul(density).mul(density))
    })
    return scatter.mul(sum).mul(sampleStep).mul(.065).mul(outdoor)
  })
}
function composite(renderer,scene,camera,clock,focus,solar,high,shadow,atlas,outdoor){
  const post=new T.PostProcessing(renderer)
  const image=pass(scene,camera)
  // Leave the opaque velocities intact under translucent billboards. The entire
  // billboard bank shares a transform, which is not the motion of its particles.
  const motion=Fn((_,builder)=>builder.material.transparent?vec4(0):vec4(velocity,0,1))
  if(high)image.setMRT(mrt({output,velocity:motion()}))
  const depth=image.getTextureNode('depth'),beauty=image.getTextureNode()
  const meters=image.getViewZNode().negate()
  let color=beauty
  if(high) {
    const temporal=traa(beauty,depth,image.getTextureNode('velocity'),camera)
    color=temporal.getTextureNode()
  }
  const shine=bloom(color,.265,.53,.97)
  const contact=ao(depth,null,camera)
  contact.radius.value=.66;contact.thickness.value=1.34;contact.scale.value=1.38
  contact.resolutionScale=.6;contact.samples.value=10
  const film=renderer.backend.isWebGPUBackend?filmWGSL:filmGLSL
  const coord=uv()
  let mist
  const chroma=Fn(()=>{
    const final=color.rgb.toVar()
    if(high){
      const texel=screenSize.xy.reciprocal()
      const dx=vec2(texel.x,0),dy=vec2(0,texel.y)
      const cross=color.sample(coord.sub(dx)).rgb.add(color.sample(coord.add(dx)).rgb)
        .add(color.sample(coord.sub(dy)).rgb).add(color.sample(coord.add(dy)).rgb)
      final.addAssign(final.sub(cross.mul(.25)).clamp(-.11,.11).mul(.42))
      const aoFactor=contact.getTextureNode().r.clamp(.1,1)
      final.mulAssign(aoFactor.mul(.73).add(.27))
      If(outdoor.greaterThan(.01),()=>{final.addAssign(mist(coord,meters))})
    }
    // Focus on the pilot. The outdoor sun scatters behind screen-space occluders.
    const blur=smoothstep(focus.add(2.7),focus.add(13),meters).mul(focus.lessThan(50).select(1,0))
    If(blur.greaterThan(.01),()=>{
      const farColor=vec3(0).toVar()
      Loop(10,({i})=>{
        const angle=float(i).mul(2.4), r=float(i).add(1).sqrt().mul(.00142)
        farColor.addAssign(color.sample(coord.add(vec2(angle.cos().mul(.61),angle.sin()).mul(blur).mul(r))).rgb)
      })
      final.assign(mix(final,farColor.div(10),blur))
    })
    const sunDist=coord.sub(solar.xy)
    const occluded=float(0).toVar()
    If(solar.z.greaterThan(.001),()=>{
      Loop(12,({i})=>{
        const q=coord.sub(sunDist.mul(float(i).add(.42).mul(.073)))
        occluded.addAssign(smoothstep(.9989,.99979,depth.sample(q).r))
      })
    })
    const sunlit=vec3(1,.493,.174).mul(occluded.mul(.010).mul(solar.z)).mul(sunDist.length().mul(-3.1).exp())
    const hdr=final.add(shine.rgb).add(sunlit)
    return vec4(film(hdr,coord.sub(.5),clock),1)
  })
  if(high){
    // Warm the same MRT pipeline used in combat before binding its light map.
    post.outputNode=beauty
    post.render()
    mist=airlight(camera,shadow,atlas,clock,outdoor)
  }
  post.outputNode=high?chroma():fxaa(chroma())
  post.needsUpdate=true
  return post
}

export async function createRenderer(canvas){
  const params=new URLSearchParams(location.search)
  const renderer=new T.WebGPURenderer({canvas,forceWebGL:params.has('webgl'),alpha:false})
  await renderer.init()
  renderer.info.autoReset=false
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFSoftShadowMap
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(40,1,.18,460)
  scene.background=new T.Color(0x223242)
  scene.environment=probe()
  const clock=uniform(0),focus=uniform(12),solar=uniform(new V())
  const atlas=surfaceAtlas()
  const dome=sky(scene,atlas,clock)
  // The r180 temporal resolve copies HDR history using a WebGPU texture
  // operation. Use an FXAA resolve when that operation is unavailable.
  const high=renderer.backend.isWebGPUBackend===true&&!params.has('fast')
  const ground=makeApron(scene,atlas,high)
  scene.fog=new T.FogExp2(0x638197,.042)
  const main=new T.DirectionalLight(0xffecd2,3)
  main.castShadow=true
  const sh=main.shadow
  sh.mapSize.set(2048,2048);sh.camera.near=.2;sh.camera.far=248
  sh.normalBias=.02;sh.bias=-.00022;sh.radius=2
  const skylight=new T.HemisphereLight(0xd5edff,0x99735f,.44)
  const rim=new T.DirectionalLight(0x93dfff,4)
  const rim2=new T.PointLight(0xff530f,139,13,1.72)
  const spot=new T.PointLight(0x84d7ff,86,12,1.7)
  scene.add(main,main.target,skylight,rim,rim.target,rim2,spot)
  const blue=new T.Color(0x527287),smog=new T.Color(0x526578)
  const softbox=new T.Color(0xffeedd),sunset=new T.Color(0xffc087)
  let ratio=1
  const outdoor=uniform(0)
  let post
  function resize(r=ratio){
    ratio=r;camera.aspect=innerWidth/innerHeight
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(devicePixelRatio,1920/innerWidth,1260/innerHeight)*ratio)
    renderer.setSize(innerWidth,innerHeight,false)
  }
  addEventListener('resize',()=>resize());resize()
  let radius=0
  function render(t,hero,outside,focal=100){
    clock.value=t;focus.value=focal;outdoor.value=outside
    const dock=1-outside
    dome.position.copy(camera.position)
    dome.visible=ground.visible=outside>.001
    scene.fog.color.copy(blue).lerp(smog,outside)
    scene.fog.density=.0071+.015*dock
    scene.environmentIntensity=.386-.15*outside
    rim.target.position.copy(hero);rim.target.position.y=5
    rim.position.copy(hero).add(new V(3,11,9))
    rim.intensity=3.18*dock+.66
    rim2.position.copy(hero).add(new V(-5,5.95,1.56))
    rim2.intensity=91*dock
    spot.position.copy(hero).add(new V(1.2,9.69,-2.3));spot.intensity=32*dock
    main.target.position.set(hero.x,4,hero.z-outside*7)
    main.position.copy(main.target.position).add(new V(-7.29,10,-7).lerp(sunVector.clone().multiplyScalar(117),outside))
    const span=outside>.02?64:9
    if(span!==radius){
      radius=span
      Object.assign(sh.camera,{left:-span,right:span,top:span,bottom:-span})
      sh.camera.updateProjectionMatrix()
      sh.normalBias=span===9?.013:.061
    }
    main.color.copy(softbox).lerp(sunset,outside)
    main.intensity=2.15+outside*1.06
    skylight.intensity=.21+.14*outside
    camera.updateMatrixWorld()
    const sunPoint=camera.position.clone().addScaledVector(sunVector,220).project(camera)
    solar.value.set(.5+.5*sunPoint.x,.5-.5*sunPoint.y,sunPoint.z<1?outside:0)
    if(!post){
      // Allocate the depth attachment before constructing the volumetric pass.
      post=composite(renderer,scene,camera,clock,focus,solar,high,sh,atlas,outdoor)
    }
    renderer.info.reset()
    post.render()
  }
  return {scene,camera,renderer,atlas,resize,render,high,ground}
}
