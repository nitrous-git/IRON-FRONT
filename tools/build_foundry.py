"""IRON FRONT | Assemble and bake the Red River refinery and its launch dock.

Run Blender in background mode with --python tools/build_foundry.py.
The saved library lays out the modules on a grid for easy inspection. Each origin
is the mounting point used by web/world.js. Measurements in metres, Y up in the
generator, Z up in the editable .blend. No imported geometry or texture sources.
"""
import bpy, random, zlib, struct, math, time
from pathlib import Path
from math import pi, tau, sin, cos, sqrt
from mathutils import Vector as V, Matrix
from mathutils.bvhtree import BVHTree
from contextlib import contextmanager
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'web' / 'public'
SRC = ROOT / 'source'
OUT.mkdir(parents=True,exist_ok=True)
SRC.mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
rng = random.Random(2184)
start=time.time()

# Periodic brushed, streaked and salt-pitted steel. Packed map channels:
# R micro relief, G roughness, B metallic. UVs use a six-metre repeat.
def weather():
    N=1024
    gen=np.random.default_rng(2985)
    def noise(w,h=None):
        h=h or w
        f=gen.standard_normal((h,w)).astype(np.float32)
        def axis(n):
            a=np.arange(N,dtype=np.float32)*(n/N)
            i=a.astype(int)
            a-=i
            return i,(i+1)%n,a*a*(3-2*a)
        x,X,u=axis(w)
        y,Y,v=axis(h)
        s=f[:,x]*(1-u)+f[:,X]*u
        return s[y,:]*(1-v[:,None])+s[Y,:]*v[:,None]
    def write(path,data):
        data=np.ascontiguousarray(np.clip(data*255,0,255),dtype=np.uint8)
        def block(tag,body):
            return struct.pack('>I',len(body))+tag+body+struct.pack('>I',zlib.crc32(tag+body))
        payload=b''.join(b'\0'+a.tobytes() for a in data)
        path.write_bytes(b'\x89PNG\r\n\x1a\n'+block(b'IHDR',struct.pack('>IIBBBBB',N,N,8,2,0,0,0))+block(b'IDAT',zlib.compress(payload,5))+block(b'IEND',b''))
    grit=noise(N)
    pits=noise(170)*.40+grit*.40+noise(70)*.39
    clouds=noise(3)*.3+noise(9)*.38+noise(19)*.30+noise(50)*.22+pits*.35
    drips=noise(54,4)*.53+noise(360,10)*.45+noise(113,8)*.44+noise(990,30)*.36
    rust=np.clip((clouds+drips*.32+pits*.22-1.01)*2.9,0,1)
    oil=np.clip((drips*.66-clouds*.74+grit*.1-.52)*.7,0,1)
    scrape=np.zeros((N,N),dtype=np.float32)
    for i in range(680):
        x,y=gen.integers(0,N,2)
        l=gen.integers(3,58)
        a=gen.uniform(-.6,.6)+(i%2)*pi/2
        k=np.arange(l)
        scrape[(y+k*sin(a)).astype(int)%N,(x+k*cos(a)).astype(int)%N]=gen.uniform(.16,.85)*np.sin(pi*k/l)
    b=.887+clouds*.094+drips*.039+pits*.056+grit*.021-.25*oil+.22*scrape
    write(OUT/'mill-albedo.png',np.stack((b-.14*rust,b-.33*rust,b-.45*rust),axis=-1))
    relief=.54+pits*.036+grit*.011+clouds*.059+rust*.113-scrape*.4
    rough=.66-pits*.10-clouds*.08+rust*.28-oil*.25-scrape*.3
    exposed=.59+clouds*.10-rust*.37+scrape*.4
    write(OUT/'mill-surface.png',np.stack((relief,rough,exposed),axis=-1))
weather()

# G-prefixed colors are light emitters.
black='171b20'; iron='343c42'; gun='48545d'; rail='60696a'; tin='909391'
alum='bbc0bb'; white='f6eacc'; rust='884329'; oxide='a8341c'; safety='e6a037'
orange='e15b20'; petrol='42616a'; concrete='8b8a81'
hot='Gff9f52'; glow='Gf9d697'; cold='Gbcf6ff'; warn='Gff3e15'; blue='G588eaa'
def material(name,light):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    nt=m.node_tree
    vc=nt.nodes.new('ShaderNodeVertexColor')
    vc.layer_name='Tint'
    vc.location=(-450,280)
    surf=nt.nodes.get('Principled BSDF')
    nt.links.new(vc.outputs['Color'],surf.inputs['Base Color'])
    surf.inputs['Metallic'].default_value=.47
    surf.inputs['Roughness'].default_value=.6
    if light:
        nt.links.new(vc.outputs['Color'],surf.inputs['Emission Color'])
        surf.inputs['Emission Strength'].default_value=3.8
    return m
paint=material('Mill steel · baked AO',False)
lights=material('Mill practicals',True)
library=bpy.data.collections.new('RED RIVER  /  Foundry kit')
bpy.context.scene.collection.children.link(library)
cursor=0
frame=Matrix.Identity(4)
def rotate(a,axis='Y'):
    return Matrix.Rotation(a,3,axis)
@contextmanager
def at(p=(0,0,0),a=0,axis='Y',q=None):
    global frame
    old=frame
    frame=frame@Matrix.Translation(V(p))@(rotate(a,axis) if q is None else q).to_4x4()
    try:
        yield
    finally:
        frame=old
def begin():
    global vtx,faces,shade,uvscale
    vtx=[];faces=[];shade=[];uvscale=1/6
def part(v,polys,mat,smooth=False):
    offset=len(vtx)
    vtx.extend(frame@V(p) for p in v)
    for i,poly in enumerate(polys):
        faces.append(tuple(offset+j for j in poly))
        shade.append((mat[i] if isinstance(mat,list) else mat,smooth,uvscale))
def plate(outline,z,d,mat,edge=None):
    """Counterclockwise outline in XY with thickness along Z."""
    n=len(outline); a=list(range(n))
    v=[(x,y,z+h*d/2) for h in [-1,1] for x,y in outline]
    polys=[a[::-1],[n+i for i in a]]
    polys.extend((i,(i+1)%n,(i+1)%n+n,i+n) for i in a)
    part(v,polys,[mat,mat]+[edge or mat]*n)
def box(x,y,z,w,h,d,m=gun,cut=0,edge=None):
    x0,x1=x-w*.5,x+w*.5
    y0,y1=y-h*.5,y+h*.5
    c=min(cut,w*.48,h*.48)
    poly=[(x0+c,y0),(x1-c,y0),(x1,y0+c),(x1,y1-c),(x1-c,y1),(x0+c,y1),(x0,y1-c),(x0,y0+c)] if c else [(x0,y0),(x1,y0),(x1,y1),(x0,y1)]
    plate(poly,z,d,m,edge)
def rod(x,y,z,r,h,m=rail,n=10,axis='y',r2=None,caps=True):
    q={'y':None,'x':rotate(-pi/2,'Z'),'z':rotate(pi/2,'X')}[axis]
    with at((x,y,z),q=q):
        top=r if r2 is None else r2
        pts=[(cos(tau*i/n),sin(tau*i/n)) for i in range(n)]
        v=[(c*rad,j*h*.5,s*rad) for j,rad in [(-1,r),(1,top)] for c,s in pts]
        part(v,[(i,i+n,(i+1)%n+n,(i+1)%n) for i in range(n)],m,n>=8)
        if caps: part(v,[list(range(n)),list(range(n,2*n))[::-1]],m)
def align(a,b):
    diff=V(b)-V(a)
    return (V(a)+V(b))*.5,V((0,1,0)).rotation_difference(diff.normalized()).to_matrix(),diff.length
def beam(a,b,w,m=gun,d=None,rounds=0):
    p,q,h=align(a,b)
    if h<1e-6:return
    with at(p,q=q):
        if rounds:rod(0,0,0,w*.5,h,m,rounds)
        else:box(0,0,0,w,h,d or w,m)
def pipe(points,r,m=rail,n=8,bend=0):
    path=[V(p) for p in points]
    if bend:
        corners=path; path=[corners[0]]
        for a,b,c in zip(corners,corners[1:],corners[2:]):
            start=b+(a-b).normalized()*min(bend,(a-b).length*.45)
            end=b+(c-b).normalized()*min(bend,(c-b).length*.45)
            for j in range(5):
                t=j/4
                path.append(start*(1-t)**2+b*(2*t*(1-t))+end*t*t)
        path.append(corners[-1])
    v=[];f=[]
    for i,p in enumerate(path):
        tangent=(path[min(len(path)-1,i+1)]-path[max(i-1,0)]).normalized()
        if i==0:s=tangent.orthogonal().normalized()
        b=tangent.cross(s).normalized()
        s=b.cross(tangent).normalized()
        for j in range(n):
            t=j*tau/n
            v.append(p+s*(r*cos(t))+b*(r*sin(t)))
            if i:
                k=(i-1)*n+j; l=(i-1)*n+(j+1)%n
                f.append((k,l,l+n,k+n))
    part(v,f,m,True)
def droop(a,b,dip,r=.04,m=black,n=10):
    pipe([V(a).lerp(V(b),i/n)+V((0,-4*dip*(i/n)*(1-i/n),0)) for i in range(n+1)],r,m,5)
def ring(y,r,w,h,m=gun,n=24):
    v=[];f=[]
    for i in range(n):
        a=tau*i/n
        v.extend([(x*cos(a),y+t*h*.5,x*sin(a)) for x,t in [(r-w/2,-1),(r+w/2,-1),(r+w/2,1),(r-w/2,1)]])
        for j in range(4):
            k=i*4+j;l=i*4+(j+1)%4
            f.append((k,l,(l+4)%(4*n),(k+4)%(4*n)))
    part(v,f,m)
def warning(x,y,z,w,h,n,mat=safety):
    box(x,y,z,w,h,.03,black)
    step=w/n
    for i in range(n):
        a=x-w/2+i*step
        plate([(a,y-h/2),(a+step*.49,y-h/2),(a+step*.98,y+h/2),(a+step*.49,y+h/2)],z+.019,.01,mat)
def fence(x,y,z,w,m=safety,steps=5,h=1.1):
    for j in range(steps+1):
        box(x+w*(-.5+j/steps),y+h*.5,z,.068,h,.068,m)
    for j in [.49,1]:box(x,y+h*j,z,w,.065,.068,m)
def cabletray(x,y,z,w,d=1.7,m=iron):
    box(x,y,z,w,.25,d,m)
    box(x,y+.03,z+d*.5,w,.18,.09,rail)
    fence(x,y,z+d*.5,w,safety,math.ceil(w/2))
    for j in range(math.ceil(w/3)):
        X=x-w*.45+j*3
        beam((X,y-.11,z+d*.44),(X,y-1,z-d*.5),.15,gun)
def lamps(x,y,z,w,m=hot,h=.14):
    box(x,y,z,w+.28,h+.19,.28,black,.06)
    box(x,y,z+.16,w,h,.06,m)
def truss(x,y,z,w,h,d,num,m=gun,th=.28):
    for side in [-1,1]:
        Z=z+d*.5*side
        for s in [-1,1]:
            box(x,y+s*h*.5,Z,w,th,th,m)
        for i in range(num):
            X=x-w*.5+i*w/num
            y0=y+h*(.5 if i%2 else -.5)
            beam((X,y0,Z),(X+w/num,2*y-y0,Z),th*.65,m)
    for i in range(num+1):
        X=x-w*.5+i*w/num
        box(X,y-h*.5,z,th,th,d,m)
def finish(name,cast=.6,rays=5):
    """Bake local cosine visibility into the tint attribute in object space."""
    global cursor
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata([(x,-z,y) for x,y,z in vtx],[],faces)
    mesh.materials.append(paint); mesh.materials.append(lights)
    mesh.update()
    mesh.uv_layers.new(name='WorldPlanar')
    tint=mesh.color_attributes.new(name='Tint',type='BYTE_COLOR',domain='CORNER')
    mesh.color_attributes.active_color=tint
    uv=mesh.uv_layers['WorldPlanar']
    bvh=BVHTree.FromPolygons(vtx,faces,all_triangles=False)
    vertAO={}
    phi=pi*(3-5**.5)
    sample=[V((cos(phi*i)*sqrt((i+.5)/rays),sin(phi*i)*sqrt((i+.5)/rays),sqrt(1-(i+.5)/rays))) for i in range(rays)]
    for i,p in enumerate(mesh.polygons):
        mat,smooth,scale=shade[i]
        lit=mat.startswith('G')
        p.material_index=1 if lit else 0
        if smooth:p.use_smooth=True
        c=tuple(k/255 for k in bytes.fromhex(mat[-6:]))
        N=V((p.normal.x,p.normal.z,-p.normal.y))
        axis=max(range(3),key=lambda i:abs(N[i]))
        u,v=[(2,1),(0,2),(0,1)][axis]
        center=V((p.center.x,p.center.z,-p.center.y))
        darkness=(.96+min(.04,N.y*.12))*rng.uniform(.945,1.04)
        if not lit and cast:
            q=V((0,0,1)).rotation_difference(N)
            test=[q@d for d in sample]
        for j in p.loop_indices:
            k=mesh.loops[j].vertex_index
            a=vtx[k]
            uv.data[j].uv=(a[u]*scale,a[v]*scale)
            if lit:ao=1
            elif cast:
                key=(k,axis,N[axis]>0)
                if key not in vertAO:
                    o=a.lerp(center,.065)+N*.018
                    occult=0
                    for d in test:
                        hit=bvh.ray_cast(o,d,cast)[3]
                        if hit is not None: occult+=1-hit/cast
                    vertAO[key]=1-.55*occult/rays
                ao=vertAO[key]*darkness
            else:ao=darkness
            tint.data[j].color_srgb=(*[min(1,x*ao) for x in c],1)
    obj=bpy.data.objects.new(name,mesh)
    library.objects.link(obj)
    obj.location=(cursor%5*100,cursor//5*90,0)
    cursor+=1
    print(f'{name:24} {sum(len(f)-2 for f in faces):7,} triangles    {time.time()-start:.1f}s',flush=True)
    return obj


# The dock is designed from 11.5m maintenance cells. Recessed machinery,
# thermal shutters and two service galleries fill several planes of depth.
def hangar():
    begin()
    box(0,13.75,-.55,11.52,28,1.1,iron)
    for k in range(6):
        x=-4.72+k*1.88
        box(x,12.4,.10,1.81,24.6,.20,gun)
        box(x,14.2,.22,1.64,6.5,.18,black)
        for y in [3.8,11.4,17.2,23]:
            box(x,y,.22,1.82,.16,.12,tin)
    for h in [2.1,10,19.8]:
        box(-1,h,.41,5.65,3.5,.48,black,.45)
        for i in range(10):
            with at((-1,h-1.4+.29*i,.72),-.34,'X'):
                box(0,0,0,5.18,.16,.42,gun)
        for k in [-1,1]:
            box(-1+k*2.72,h,.7,.14,2.85,.24,rail)
    for i in range(6):
        x=[-5,-4.48,2.43,3.23,3.98,4.78][i]
        r=[.23,.18,.25,.38,.26,.4][i]
        m=[oxide,gun,tin,rust,gun,rail][i]
        rod(x,13,.85,r,26,m,9)
        for y in [1,4.6,9,15,21]:
            rod(x,y,.85,r+.052,.16,iron,9)
        if i in (0,2,3):
            pipe([(x,12,1),(x,12,1.8),(x,14,1.8),(x,14,1)],r*.8,tin,7,.36)
    for x in [-5.57,5.57]:
        box(x,13.25,1.18,.35,26.5,2.4,gun)
        box(x,13.25,2.34,.77,26.5,.31,iron)
        for y in [2.8,9.5,16.9,23]:
            box(x,y,2.54,.60,5.35,.14,rail,.18)
            box(x,y,2.65,.34,4.9,.09,black)
            if y in (9.5,16.9):box(x,y,2.73,.12,4.45,.06,cold)
            for s in [-1,1]:
                box(x,y+s*2.48,2.68,.58,.19,.1,safety)
    for y in [4.9,13.6,20.7]:
        cabletray(0,y,1.93,11.48,1.6)
        lamps(-1.9,y-.26,2.5,2.9,hot)
        lamps(3.9,y-.26,2.5,.64,warn)
        box(-.6,y-.77,.9,5.76,.64,.37,black)
        for i in range(10):
            box(-3.06+i*.55,y-.77,1.13,.33,.15,.10,rng.choice([rail,blue,black,hot]))
    for j in range(3):
        droop((-5.3,19.3+j*.17,2.43),(-.5+j*.34,14,2.19),1.25+j*.32,.049+j*.008,black)
    warning(2.54,4.98,2.8,2.94,.31,8)
    finish('ServiceCell',1.7)

    # 23m rear bulkhead, air intake and independent spinning extractor.
    begin()
    box(0,13.6,-.75,23.1,28,1.5,iron)
    for x in range(-11,12):
        box(x,13,.1,.91,26,.19,gun)
        box(x,21,.22,.24,9,.18,iron)
    for x in [-9.65,9.65]:
        for i in range(4):
            X=x-1.23+.82*i
            rod(X,13,.76,.37,26,[gun,tin,oxide,gun][i])
            for y in [1,6,15.5,20.6]:rod(X,y,.76,.42,.28,iron)
        box(x,9.7,1.52,3.75,7.9,.38,black,.46)
        for j in range(5):
            box(x-1.2+.6*j,9.7,1.76,.25,7,.22,cold)
        for s in [-1,1]:
            box(x,9.7+s*3.2,1.95,3.5,.18,.15,iron)
    for r,z,h,m in [(7.45,.61,.63,black),(7.13,1,.31,gun),(6.88,1.23,.33,blue),(6.73,1.46,.28,black),(6.25,1.64,.20,rail),(5.95,1.78,.16,blue)]:
        rod(0,10,z,r,h,m,48,'z')
    for i in range(24):
        with at((0,10,1.77),i*tau/24,'Z'):
            box(0,6.85,0,1.62,.85,.60,gun,.12,iron)
            box(0,6.94,.33,1.28,.33,.1,rail)
            if i%3==0:box(0,6.94,.42,.78,.13,.08,hot)
    for y in [2.3,17.85,23.1]:
        cabletray(0,y,1.77,23,2.6)
        for x in [-7,-2,2,7]:
            lamps(x,y-.35,2.7,2.6,hot)
    for x in [-8,8]:
        droop((x,25,2.85),(x*.6,18,2.96),2,.12,black)
    finish('IntakeWall',1.7)
    begin()
    for j in range(15):
        with at((0,0,0),j*tau/15,'Z'):
            with at((0,0,0),.31,'Y'):
                plate([(-.12,1),(.44,1),(1.38,5.68),(-.57,5.92)],0,.08,iron)
    rod(0,0,0,1.66,.8,gun,32,'z')
    rod(0,0,.52,1.32,.24,black,32,'z')
    rod(0,0,.70,.69,.33,rail,16,'z')
    for a in range(12):
        rod(cos(a*tau/12),sin(a*tau/12),.69,.085,.11,tin,6,'z')
    finish('Extractor',.83)

    begin()
    # Main box girder and underside fluorescent bays.
    truss(0,0,0,46,3.3,1.6,24,iron,.32)
    for x in [-17,-8,0,8,17]:
        box(x,-1.94,0,5.28,.66,2.54,gun,.15)
        for z in [-.88,-.45,0,.45,.88]:
            box(x,-2.3,z,4.9,.09,.21,cold)
    for side in [-1,1]:
        X=side*22
        beam((X,-9,0),(X-side*6.8,-1.35,0),1.06,iron,1.6)
        beam((X,-8,.91),(X-side*6.8,-1.35,.91),.44,orange,.13)
        for j in range(3):
            droop((X-side*7,-1,1.12),(X,-9,1.1),.6+j*.67,.063,black)
    finish('RoofTruss',.72)

    begin()
    box(0,27.9,0,46,.8,49,iron)
    for x in range(-20,21,4):
        box(x,27.41,0,3.88,.24,48,gun)
        rod(x,26.85,0,.35,48,iron,8,'z')
    for x in [-14,-9.5,9.5,14]:
        box(x,22.6,0,.46,1.16,48,oxide)
        for s in [-1,1]:
            box(x,22.6+s*.55,0,.76,.19,48,iron)
        rod(x+.64,23.4,0,.21,48,tin,8,'z')
    finish('DockCeiling',.6)

    begin()
    # Robotic maintenance elevator, hanging bundle and winch.
    truss(0,0,0,7,1.7,4,6,orange,.23)
    box(0,-1.14,0,6.7,.65,4.42,gun,.26)
    for s in [-1,1]:
        box(s*2.1,-2,0,1.48,1.7,3.4,orange,.29)
        rod(s*2.12,-2,0,.63,3.7,black,12,'z')
        rod(s*2.12,-2,0,.46,3.88,tin,12,'z')
        for z in [-1,1]:
            Z=z*1.64
            beam((s*2.55,-2,Z),(s*1.84,-7.85,Z),.12,iron,rounds=6)
            beam((s*2.94,-2,Z),(s*2.18,-7.85,Z),.11,black,rounds=6)
        box(s*1.6,-8.5,0,1.86,1.86,3.9,safety,.35,iron)
        for z in [-1,1]:
            with at((s*1.59,-9.3,z*1.2),s*.32,'Z'):
                box(0,-1,0,.82,2.7,.85,gun,.19,iron)
                rod(0,-2,0,.47,1.03,black,12,'z')
                rod(0,-2,0,.26,1.1,tin,10,'z')
                box(-s*.55,-2.57,0,1.58,.64,.65,orange,.15)
        warning(s*1.6,-8.45,1.98,1.74,.74,4)
        lamps(s*2,-.9,2.18,1.05,hot)
    box(0,-8.63,0,2.45,.8,2.7,iron)
    lamps(0,-8.63,1.37,1.1,warn,.22)
    for j in range(4):
        droop((-3.4,.13,2.2),(-8,-3.8,1.75+j*.18),5.42+j*.37,.07,black,15)
    finish('Winch',.95)

    # Circular launch rail, sunk into the surrounding apron.
    begin()
    box(0,-.42,0,46.5,.43,48,black)
    for i in range(10):
        for j in range(10):
            x=(i-4.5)*4.6;z=(j-4.5)*4.8
            if x*x+z*z>9**2:box(x,-.108,z,4.57,.18,4.77,gun)
    rod(0,-.067,0,10.74,.12,iron,72)
    for r,w,m in [(10.62,.23,rail),(10.07,.62,black),(9.53,.19,orange),(8.93,.79,gun),(8.34,.32,black),(7.94,.08,tin),(6.32,.42,black),(6.62,.09,rail),(5.7,.1,safety),(4,.13,gun)]:
        ring(-.037,r,w,.067,m,72)
    for i in range(60):
        with at(a=i*tau/60):
            box(0,-.022,8.99,.83,.046,.82,rail if i%5 else safety)
            if i%3==0:
                box(0,-.022,10.05,.85,.048,.15,hot)
                box(0,-.022,6.32,.35,.048,.12,cold)
    for s in [-1,1]:
        for i in range(25):
            z=-23+i*1.9
            box(s*11.3,-.021,z,.21,.04,1.73,safety)
            box(s*13.3,-.021,z,.66,.04,1.73,black)
            if i%3==0:box(s*13.3,.008,z,.23,.028,1.3,hot)
        for x in [4.75,5.8,7.84]:
            box(x*s,-.021,-17,.17,.035,13.8,tin if x<6 else orange)
        for i in range(7):
            z=-12-i*1.66
            with at((s*6.81,-.008,z),s*.29):box(0,0,0,1.68,.025,.38,safety)
    finish('LaunchApron',.23,3)

    begin()
    # Sliding armored door. Reverse side duplicated ribs are modeled.
    box(0,8.84,0,20.35,18.36,.8,iron)
    for s in [-1,1]:
        with at(a=0 if s==1 else pi):
            for i in range(6):
                y=i*2.96+1.48
                box(0,y,.57,19.88,2.88,.39,gun,.32,black)
                for x in [-7.2,-2.45,2.45,7.2]:
                    box(x,y,.8,4.4,2.26,.15,iron,.25)
                    box(x,y,.91,4.02,1.98,.14,gun,.18)
                for a in [-1,1]:
                    box(a*8.76,y,1.06,.41,2.31,.14,oxide)
            for a in [-1,1]:
                for x in [5.05,9.53]:
                    box(a*x,8.89,1.11,.65,18.13,.4,rail)
                    box(a*x,8.89,1.35,.34,17.7,.15,iron)
                    for y in [1.6,7.5,13.4]:
                        box(a*x,y,1.46,.21,2.05,.064,warn)
            for y in [.74,17.32]:
                warning(0,y,1.5,20.15,.63,30)
    finish('Shutter',.7)
    begin()
    for s in [-1,1]:
        box(16.65*s,13.7,0,12.96,27.4,2.9,iron)
        for x in [10.98,19.5,22]:
            box(x*s,13.8,0,1.26,27.6,4.48,gun)
            box(x*s,13,0,.52,26,4.81,orange)
        for j in range(3):
            x=(12.61+j*2.12)*s
            rod(x,13.3,1.92,.69,26.6,rail if j!=1 else oxide,12)
            for y in [2.9,11.3,19.2]:
                rod(x,y,1.92,.83,.39,iron,12)
        for y in [5.1,12.9,19,24]:
            cabletray(s*16.9,y,2.85,11.88,1.82)
            lamps(s*16.9,y-.42,3.5,3.4,cold,.2)
            lamps(s*11.97,y-.47,3.5,.91,hot)
        for y in [1.7,7.9,14]:
            box(s*10.59,y,0,.16,3.3,4.93,hot)
        warning(s*16.7,4.35,3.83,6.14,.73,9)
    box(0,23.1,0,21,9.9,2.94,iron)
    for y in [18.78,23.26]:
        truss(0,y,0,20.7,1.4,4.5,13,rail)
        for x in [-7.3,-3,3,7.3]:
            lamps(x,y-.33,2.44,2.74,hot,.26)
    finish('Airlock',1.1)




def exterior():
    global uvscale
    # A counterflow cooling tower, flared at both ends. The skirt is carried
    # by diagonal concrete columns, with the dark wet interior open to sky.
    begin(); uvscale=1/17
    def profile(y):return 12.2+(y-41)**2*.0048
    Y=[7,9,14,21,27,35,41,46,50,54,56,59]
    for lo,hi in zip(Y,Y[1:]):
        m=oxide if lo in (50,54) else concrete if lo>9 else rail
        rod(0,(hi+lo)/2,0,profile(lo),hi-lo,m,48,r2=profile(hi),caps=False)
    for i in range(34):
        a=i*tau/34
        with at(a=a):
            beam((-1.78,0,19),(1.78,7.4,17.6),.67,concrete,.93)
            beam((1.78,0,19),(-1.78,7.4,17.6),.67,rail,.93)
    for y,m,w,h in [(7,iron,1,.54),(8,tin,.6,.51),(42,rail,.31,.27),(49.82,iron,.36,.28),(56,rail,.38,.39),(58,iron,1.56,.48),(59,rail,.38,.48)]:
        ring(y,profile(y),w,h,m,48)
    for a in range(4):
        with at(a=a*pi/2):
            pipe([(0,0,20.64)]+[(0,y,profile(y)+.46) for y in Y],.17,iron,6)
            box(0,59.6,13.84,.46,1,.46,iron)
            box(0,60.3,13.84,.37,.47,.37,warn)
    rod(0,2,0,15.7,3,black,32)
    finish('Cooling',3.2,3)

    # Compressor and pressure towers. Pipes return to either side of three
    # circular access levels. Ring decks have braces and navigation lights.
    begin(); uvscale=1/9
    for y,r,h,m,r2 in [(4,7,8,iron,7),(10,7,4,gun,6.3),(21.5,6.3,19,tin,6.3),(32.5,6.3,3,rail,5.6),(35,5.6,2.4,oxide,5.6),(37.4,5.6,2.4,tin,5.6),(40.1,5.6,3,rail,2.9),(42.3,2.9,1.7,iron,2.9)]:
        rod(0,y,0,r,h,m,28,r2=r2)
    for y in [9.2,22,33.48]:
        r=7.8 if y<30 else 7.46
        ring(y,r-.81,2.13,.51,gun,28)
        ring(y+1,r+.2,.11,.11,safety,28)
        ring(y-.03,r+.23,.17,.27,rust,28)
        for i in range(16):
            with at(a=i*tau/16):
                box(0,y+.53,r+.22,.093,1.12,.093,safety)
                beam((0,y-2.2,5.49),(0,y-.17,r+.1),.23,iron)
                if i%4==0:box(0,y-.06,r+.43,.85,.19,.22,hot)
    for i in range(10):
        with at(a=i*tau/10):
            h=rng.choice([16.3,24,28,32.2,39.3]); R=rng.choice([.36,.61,.64])
            z=rng.choice([6.97,7.84,8.25])
            m=[rust,gun,rail,tin,oxide][i%5]
            pipe([(0,.05,z),(0,h,z),(0,h,3.5)],R,m,8,2.25)
            if i%2==0:
                rod(1.32,16,6.56,.23,32,gun,8)
            for j in [5,12,22.6,29]:
                if j<h-1:rod(0,j,z,R+.1,.28,iron,8)
    for a in [0,pi]:
        with at(a=a):
            truss(0,43,0,7,2.3,1.7,6,iron,.13)
            rod(1.44,46.34,1,.52,9.38,oxide)
            rod(1.44,51.2,1,.32,.45,warn)
            beam((-1.44,42,0),(-1.44,56,0),.19,iron)
    finish('Condenser',2.35,4)

    begin(); uvscale=1/11
    for idx,(x,z,scale) in enumerate([(-4,-1,1),(2,3,.84),(5,-4,1.12)]):
        with at((x,0,z)):
            rod(0,6,0,3.55,12,iron,16,r2=2.75)
            h=49*scale
            rod(0,12+h*.5,0,2.75,h,rail,16,r2=1.84)
            for f in [.32,.52,.72,.94]:
                y=12+h*f; r=2.79-.92*f
                rod(0,y,0,r,4,oxide,16,r2=r-.07,caps=False)
                ring(y+2,r-.02,.26,.26,iron,16)
            ring(12+h,1.93,.42,.82,black,16)
            ring(10+h,2.26,.98,.24,gun,16)
            rod(0,12.01+h,0,1.87,.19,black,16)
            box(.1,10.6+h,2.32,.21,.9,.21,iron)
            box(.1,11.16+h,2.32,.32,.42,.32,warn)
            for side in [-1,1]:
                beam((side*.34,2,3.28),(side*.34,10+h,1.98),.107,gun)
    for y in [15.7,30.29]:
        box(0,y,0,15,.3,11.3,iron)
        truss(0,y-.79,0,15,1.55,11,9,gun,.2)
        fence(0,y+.18,5.48,15,safety,8)
        lamps(0,y,5.68,2,hot)
    finish('Flues',1.2,4)

    # Saw-tooth steel mill with turbine galleries and a row of tall skylights.
    begin(); uvscale=1/8
    box(0,10,0,31.82,20,21,iron)
    for i in range(4):
        x=-12+i*8
        plate([(x-4,19.8),(x+4,19.8),(x+3.97,24.8),(x+2.2,24.8)],0,20.91,gun,rail)
        box(x+3.96,22.81,0,.17,2.6,19.7,black)
        for j in range(5):
            box(x+4.07,22.81,j*3.9-7.8,.11,1.86,3.45,blue if i%3 else iron)
        beam((x-4,20,0),(x+2.15,24.82,0),.21,iron,21.6)
        box(x+3.25,24.9,0,2.4,.25,21.7,rail)
    for side in [0,pi]:
        with at(a=side):
            for i in range(8):
                x=-13.83+i*3.96
                box(x,9,10.58,3.77,17.97,.22,rail)
                box(x,10,10.77,.16,19.9,.3,iron)
                box(x,15,10.91,3.21,3.32,.48,black)
                for j in range(4):
                    box(x-1.19+.79*j,15,11.18,.68,2.75,.14,rng.choice([black,iron,blue,hot,glow]))
                if i in (0,3,6):
                    rod(x,11,11.6,.51,22,gun,8)
                    rod(x,14,11.6,.58,.38,oxide,8)
                    rod(x,22,11.6,.6,.4,iron,8)
            cabletray(0,11.28,11.44,32,2.5)
            box(0,18,11,32,.55,.57,rust)
            for x in [-10,0,10]:lamps(x,10.85,12.71,3.63,hot)
            for x in [-6.5,5.8]:
                box(x,7.6,11.78,6.56,4.53,1.55,gun,.41)
                for j in range(6):box(x,6.15+j*.57,12.65,5.84,.32,.4,iron)
    for y in [11.4,18]:
        box(0,y,0,32.46,.53,21.3,gun)
    finish('TurbineMill',1.72,4)

    # Yellow gantry, angled boom, cab, pin joint, hoist and catenary stays.
    begin(); uvscale=1/10
    for s in [-1,1]:
        for t in [-1,1]:
            x=9*s; z=6*t
            box(x,1.3,z,4.6,2.76,5.32,gun,.4)
            beam((x,1,z),(3.7*s,28,3.1*t),1.36,orange,1.48)
            beam((x,2,z),(x-.6*s,6,z-.55*t),1.79,iron,1.79)
        beam((9*s,2,6),(5*s,22,-4),.58,rust)
        beam((9*s,2,-6),(5*s,22,4),.58,rust)
        box(0,25,3*s,13,1.76,1.83,orange)
    box(0,27.7,0,12.55,2.21,10.56,iron,.57)
    rod(0,29.3,0,5.6,1.17,gun,24)
    box(-4,31,0,21.38,2.5,9.42,orange,.34)
    for i in range(4):box(-13.3+i*1.9,34,0,1.61,4.76,6.81,gun,.26)
    box(3.64,33.7,3.96,5.89,4.95,3.86,rust,.53)
    box(4.26,34.42,4.1,5.16,2.73,4.32,black,.42)
    for j in range(3):
        box(2.8+j*1.55,34.42,6.33,1.29,2.27,.1,blue)
    cabletray(-4,30,5,20,2.61)
    for side in [-1,1]:
        z=side*2.9
        beam((-6,31,z),(-2,52,z),1.14,orange)
        beam((4,31,z),(-2,52,z),1.14,rust)
        rod(3,33,z,1.87,.81,gun,12,'z')
        for y in [36,40,44,48]:
            w=(52-y)*.42
            beam((-2-w/2,y,z),(-2+w/2,y,z),.29,iron)
        for j in range(2):
            droop((-2,52,z),(-13+j*1.7,34,z),.29,.12,black)
            droop((-2,52,z),(44-j*10,44-j*2.37,z*.57),.65+j*.44,.14,iron)
    box(-2,52,0,3,2.12,7.1,iron)
    box(-2,53.31,0,.43,.65,.43,warn)
    with at((3,33,0),.23,'Z'):
        truss(22,0,0,44,3.78,3.8,25,orange,.47)
        box(44,0,0,2.15,4.68,4.47,rust,.43)
        rod(44,0,0,1.59,4.95,iron,16,'z')
        rod(44,0,0,1.07,5.13,rail,16,'z')
        for j in range(7):box(2+j*6,-1.93,0,1.32,.24,4.37,white)
    for s in [-1,1]:
        box(46,33,s*1.65,.11,20,.11,black)
    box(46,22.72,0,1.63,2.07,4.29,safety,.35)
    box(46,21.4,0,2.89,1.11,5.69,iron)
    lamps(46,22.68,2.17,.86,hot)
    finish('LuffingCrane',1.3,4)

    begin()
    # Hot oil feed bridge and insulated return lines.
    truss(0,0,0,52,3,5,21,iron,.31)
    for i in range(3):
        z=i*1.45-1.45
        r=[.53,.76,.59][i]
        rod(0,.18,z,r,52.25,[oxide,rail,rust][i],12,'x')
        for x in [-22,-10,0,10,22]:
            rod(x,.18,z,r+.09,.31,gun,8,'x')
    cabletray(0,-1.6,3.09,52,1.3)
    for x in [-19,-9,0,9,19]:
        lamps(x,-1.84,3.39,1.79,hot)
    for i in range(3):
        droop((-26,-1,2+i*.27),(26,-1,2+i*.27),3+i*.64,.098,black,15)
    finish('SupplyLine',1.31,4)


    begin()
    # Perimeter cooling trench. Each repeat accommodates two raised markers.
    box(0,3.43,-.95,16.04,7.12,2,gun)
    for i in range(4):
        x=-6+i*4
        box(x,3.4,.08,3.92,6.75,.31,concrete)
        box(x,3,.27,3.53,3.53,.16,rail,.26)
        box(x,.56,.3,3.89,1.05,.55,iron)
        box(x,5.94,.31,3.89,.45,.17,oxide)
        for j in range(3):box(x,2.49+j*.54,.43,2.9,.25,.16,iron)
    for x in [-7.64,0,7.64]:
        box(x,3.8,.88,.67,7.68,1.88,iron)
        box(x,4.68,1.87,.35,5.26,.13,rail)
        box(x,5.98,2,.18,1.51,.15,hot if x==0 else gun)
        box(x,.87,1.9,.93,2.1,1.45,gun,.24)
    for y,m in [(2.11,rail),(3.48,rust)]:
        rod(0,y,1.03,.58,16.02,m,10,'x')
        for x in [-5.6,-2.4,2.4,5.6]:
            rod(x,y,1.03,.67,.23,iron,8,'x')
    cabletray(0,7.27,.47,16.04,2.85,gun)
    for x in [-3.7,3.7]:
        lamps(x,6.89,1.86,1.76,glow,.21)
    finish('Retainer',1.45,4)

    begin()
    # Floodlight unit and lightning arrestor.
    rod(0,7.3,0,.33,14.6,gun,8,r2=.17)
    rod(0,2.6,0,.61,5.2,iron,8)
    rod(0,4,0,.65,.85,orange,8)
    for side in [-1,1]:
        beam((0,12,0),(2*side,14.42,0),.13,rail)
    with at((0,15,0),.42,'X'):
        box(0,0,0,4.73,1.93,.52,iron,.16)
        for i in range(5):
            for j in [-1,1]:
                box((i-2)*.89,j*.4,.29,.72,.64,.18,glow,.06)
    box(0,17,0,.16,2,.15,iron)
    box(0,18.17,0,.2,.37,.21,warn)
    finish('ArcLamp',.44,3)

    begin()
    # Buckled maintenance platform and sheared compressor pipe, rebar and rubble.
    with at((-2,3.8,0),-.39,'Z'):
        truss(0,0,0,10,1.1,2.14,8,gun,.19)
        fence(0,.52,1,10,rust,7)
        rod(0,-.28,0,.74,10.47,oxide,12,'x')
        rod(5.29,-.28,0,.81,.26,iron,16,'x')
        rod(5.43,-.28,0,.68,.04,black,16,'x')
        rod(5.46,-.28,0,.28,.06,hot,12,'x')
        droop((-5,.47,1.02),(2,-.7,1.52),2.21,.06,black)
    for j in range(5):
        x=2.72+.69*j
        beam((x,0,-1),(x-.61,2.39+rng.random()*2,0),.097,iron)
    for i in range(48):
        x=rng.uniform(-6.75,7)
        z=rng.uniform(-1.56,1.56)
        with at((x,rng.random()*.52,z),rng.random()*pi):
            with at(a=rng.uniform(-1,1),axis='Z'):
                box(0,0,0,rng.uniform(.53,2.3),rng.uniform(.19,.99),rng.uniform(.39,1.4),rng.choice([iron,black,concrete,gun]))
    for i in range(4):
        beam((2+i,.2,-.6),(3+i,rng.random()*4,1.23),.28,rail,.47)
    finish('Rupture',1.14,4)

    begin()
    # Molecular sieve pumping skid. This is 6.6m high ballistic cover.
    box(0,.32,0,8.68,.71,6.34,iron,.17)
    box(0,2.66,0,8.29,4.65,5.91,gun,.43)
    box(0,5.05,0,8.52,.44,6.2,black)
    box(0,5.37,0,8.32,.22,6.06,tin,.12)
    for side in [0,pi]:
        with at(a=side):
            box(-.55,2.63,3.02,5.55,3.37,.26,iron,.37)
            box(-.55,2.63,3.17,5.21,3.18,.2,oxide,.32)
            box(-.55,2.63,3.29,4.92,2.88,.17,black,.24)
            for j in range(8):
                with at((-.55,1.49+.32*j,3.4),-.23,'X'):
                    box(0,0,0,4.52,.19,.33,rail)
            for x in [-3.78,2.56,3.81]:
                box(x,2.78,3.11,.35,4.84,.41,iron)
                box(x,4.03,3.37,.18,1.42,.13,safety)
            lamps(0,4.57,3.16,2.16,hot,.13)
            warning(-2.36,.56,3.21,3.18,.41,6)
            for j in range(2):
                x=2.91+.38*j
                pipe([(x,.53,3.08),(x,2.9,3.46),(x,3.6,2.75)],.138,oxide if j==0 else tin,8,.26)
        with at(a=side+pi/2):
            for j in range(4):
                x=-1.9+j*1.27
                box(x,2.74,4.17,1.18,4.32,.19,rail,.17)
                box(x,2.73,4.28,.83,3.81,.16,gun,.16)
                box(x,3.89,4.4,.55,.48,.18,tin)
            rod(0,2.13,4.45,.27,5.19,rust,10,'x')
            for x in [-2.29,0,2.29]:
                rod(x,2.13,4.45,.32,.24,iron,8,'x')
            lamps(0,4.57,4.46,1.14,glow)
    for x in [-2.41,2.41]:
        rod(x,5.69,0,1.61,.47,gun,24)
        rod(x,5.97,0,1.44,.18,black,24)
        ring(6.07,1.42,.12,.15,oxide)
        for j in range(8):
            with at((x,6.11,0),j*pi/8):
                box(0,0,0,.046,.06,2.88,tin)
    for x in [-.61,0,.61]:
        pipe([(x,5.15,-1.91),(x,6.37,-1.91),(x,6.37,1.91),(x,5.15,1.91)],.237,rust if x==0 else rail,8,.39)
    finish('Pump',.91,6)

    begin()
    # Armored freight, corner blocks, locking rails and lift pockets.
    box(0,1.94,0,6.24,3.69,3.82,oxide,.14,rust)
    for a in [0,pi]:
        with at(a=a):
            for j in range(14):
                x=-2.75+.423*j
                box(x,1.94,1.94,.27,3.28,.16,orange,.11,rust)
            for y in [.21,3.65]:
                box(0,y,2,6.55,.27,.29,gun,.065,iron)
                for x in [-2.31,2.31]:
                    box(x,y,2.16,.62,.17,.04,white)
            for x in [-3,3]:
                box(x,1.96,2.03,.27,3.62,.21,iron,.08)
                box(x,1.96,2.19,.13,2.59,.14,rail)
                for y in [.21,3.65]:
                    box(x,y,2.09,.53,.38,.29,tin,.061,gun)
                    box(x,y,2.24,.27,.14,.052,black)
            box(.04,2.13,2.041,1.98,1.29,.10,oxide,.14)
            box(.04,2.13,2.098,1.83,1.16,.04,black,.10)
            warning(1.83,.67,2.05,1.55,.41,4)
        with at(a=a+pi/2):
            box(0,1.96,3.09,3.93,3.7,.23,iron,.1)
            for x in [-.93,.93]:
                box(x,1.96,3.23,1.75,3.22,.17,oxide,.19,rust)
                for j in range(5):
                    box(x,.88+j*.55,3.34,1.48,.34,.12,rust)
                rod(x*.53,1.94,3.44,.078,3.23,tin,7)
                for y in [.66,2.79]:
                    box(x*.53,y,3.48,.3,.12,.13,gun)
                box(x*.71,1.34,3.57,.67,.12,.11,safety)
    for j in range(12):
        box(-2.59+j*.475,3.81,0,.19,.11,3.71,rust)
    finish('Freight',.68,6)

    begin()
    # Volatile cryogenic cell. Red pressure band and glowing local indicator.
    for y,r,h,m,r2 in [(.22,1.72,.44,iron,1.72),(.56,1.62,.32,rail,1.49),(2.07,1.49,2.7,safety,1.49),(3.64,1.49,.44,oxide,1.24),(3.97,1.24,.22,gun,1.24)]:
        rod(0,y,0,r,h,m,24,r2=r2)
    for y,r,h,m in [(.64,1.65,.19,black),(.96,1.51,.19,oxide),(2.22,1.53,.93,oxide),(2.77,1.51,.12,white),(1.63,1.51,.12,white),(3.3,1.58,.25,iron),(3.51,1.56,.15,warn)]:
        rod(0,y,0,r,h,m,24,caps=False)
    for i in range(4):
        with at(a=i*pi/2):
            box(0,2.18,1.51,.75,.75,.11,white,.29)
            box(0,2.21,1.59,.16,.33,.06,black)
            box(0,1.97,1.59,.16,.08,.06,black)
            with at(a=pi/4):
                box(0,2.12,1.52,.28,3.78,.34,gun,.07)
                for y in [.72,3.49]:
                    box(0,y,1.71,.36,.31,.11,iron)
    rod(0,4.11,0,.71,.21,black,16)
    rod(0,4.21,0,.52,.12,rail,16)
    finish('FuelCell',.67,6)

    # Distant low-cost features. A compact multi-level silhouette.
    begin(); uvscale=1/15
    for i in range(6):
        x=-18+i*7.1
        h=rng.uniform(11,27)
        box(x,h/2,0,7.2,h,12,gun)
        box(x,h-.7,-.1,7.4,1.64,12.66,iron)
        rod(x+1,h+4,0,.51,rng.uniform(9,22),iron,7)
        rod(x+2.75,h+2.5,2,.26,7,rust,7)
        for y in [h*.39,h*.71]:
            box(x,y,6.16,5.2,.43,.47,rng.choice([hot,rail,iron]))
    finish('Horizon',0)


    begin()
    # Exterior launch tower encloses the counterweight travel behind armor.
    box(0,27.62,-4,24.64,19.25,4.25,iron,.83)
    for i in range(8):
        box(-10.36+i*2.96,28.35,-1.76,2.83,15.87,.47,gun,.14)
    for x in [-10.83,-8.76,8.76,10.83]:
        box(x,27.88,-1.24,1.24,18.4,1.48,oxide,.54)
        box(x,27.74,-.38,.44,16.75,.26,iron)
    for x in [-18.45,18.45]:
        box(x,14.9,-2,10.3,29.85,4.7,gun,.59)
        for i in range(6):
            X=x-3.97+i*1.59
            rod(X,16,.68,.62,32,rail if i%3 else oxide,9)
            for y in [3,11,17,25,31.7]:
                rod(X,y,.68,.74,.46,iron,9)
        for y in [7.2,17.6,26.3]:
            cabletray(x,y,2,10.7)
            lamps(x,y-.4,2.9,4.26,glow)
        box(x,31.63,0,10.77,1.75,5.57,iron,.32)
        rod(x,35,0,.25,6,gun,8)
        rod(x,38,0,.28,.48,warn,8)
    truss(0,19.77,-.57,25.28,2.38,4.57,15,rust,.32)
    cabletray(0,36.6,-.21,24,2.66)
    for x in [-9,-5,0,5,9]:lamps(x,20.26,1.98,2.96,hot,.37)
    for s in [-1,1]:
        box(11.68*s,10,0,2.48,19.96,5.4,gun,.29)
        box(11.68*s,10,2.75,1.67,19.51,.52,rust)
        for h in [3,8,13,18]:
            box(11.68*s,h,3.12,1.07,3.64,.35,iron)
            box(11.68*s,h,3.33,.39,2.86,.21,hot)
        for i in range(3):droop((22.3*s,30,2.35),(10.85*s,22.24,1.66),3.38+i*1.2,.13,black)
    finish('SiloFrame',1.37,4)

    begin()
    for i in range(4):
        droop((-25,0,-1.5+i),(25,0,-1.5+i),6+.67*(i%3),.083,black,20)
    finish('PowerFeed',0)

    # Power pillars are also the end stops for the refinery's automated
    # crucible train. Place the mounting ring at the local origin.
    begin()
    for s in [-1,1]:
        box(s*1.36,-20,0,.82,40,1.28,iron)
        box(s*1.36,-19.5,.64,.55,39,.14,oxide)
        for j in range(7):
            y=-3.31-j*5.4
            beam((s*1.36,y,0),(-s*1.36,y-5.4,0),.25,rail)
            box(s*1.36,y,0,1.1,.43,1.61,gun)
    box(0,-1.04,0,4.98,2.76,4.21,iron,.48)
    box(0,.28,0,6.21,.57,5.51,oxide,.11)
    warning(0,-.39,2.171,3.93,.69,11)
    for z in [-1.5,-.5,.5,1.5]:
        rod(0,.45,z,.38,4.1,rail,10,'x')
        for x in [-2.14,2.14]:
            rod(x,.45,z,.465,.33,black,10,'x')
    cabletray(0,-2.46,2.75,6.54)
    lamps(0,-2.97,3.47,3.4,glow)
    rod(0,2.75,0,.13,4.64,rail,8)
    rod(0,5.17,0,.22,.47,warn,8)
    finish('Anchor',1,4)

    begin()
    truss(0,0,0,26,2.77,2.36,12,gun,.28)
    for z in [-1.18,1.18]:
        box(0,-1.65,z,26,.36,.45,iron)
        box(0,1.59,z,26,.46,.57,rust)
    for x in [-9,0,9]:
        lamps(x,-1.67,1.46,2,hot,.142)
    fence(0,1.83,1.23,26,rail,11)
    rod(0,.31,0,.4,26,oxide,8,'x')
    for x in [-8,0,8]: rod(x,.31,0,.51,.31,iron,8,'x')
    finish('Guideway',1,3)

    begin()
    box(0,-2.15,0,8.33,2.11,4.61,iron,.49)
    box(0,-3.24,0,7.14,.63,4.25,safety,.17)
    for s in [-1,1]:
        for x in [-2.59,2.59]:
            rod(x,-1.37,1.93*s,.795,.92,black,12,'z')
            rod(x,-1.37,2.36*s,.546,.24,rail,12,'z')
            beam((x,-3,1.74*s),(x*1.46,-8,1.62*s),.155,black,rounds=6)
        with at(a=0 if s==1 else pi):
            warning(0,-2.17,2.366,2.62,.93,7)
            lamps(3.42,-2.12,2.38,.52,warn,.32)
            box(0,-8,1.93,8.52,1.09,.36,oxide,.13)
            for x in [-3.69,3.69]:
                box(x,-8.07,1.93,.69,1.39,.96,iron,.09)
            lamps(-1.6,-8.16,2.13,1.26,glow)
    rod(0,-11.01,0,2.32,5.75,gun,16,r2=3.71)
    for y,r in [(-13.426,2.56),(-11.76,3.066),(-9.25,3.678),(-8.26,3.822)]:
        rod(0,y,0,r,.387,iron,16)
        rod(0,y+.231,0,r,.077,hot,16)
    for j in range(12):
        with at(a=j*tau/12):
            beam((0,-13.29,2.43),(0,-8.24,3.65),.22,rust)
    rod(0,-7.87,0,3.336,.14,hot,16)
    rod(0,-13.89,0,1.88,.195,hot,16)
    finish('Crucible',1,4)

    begin()
    for i in range(32):
        with at((rng.uniform(-6,6),.013,rng.uniform(-2,2)),rng.random()*tau):
            with at(a=rng.uniform(-1.3,1.3),axis='Z'):
                box(0,0,0,.1+rng.random()*.39,.056+rng.random()*.17,.1+rng.random()*.39,rng.choice([iron,gun,black,rail,rust,concrete]))
    finish('Shrapnel',.32,3)


def export():
    bpy.context.scene.view_settings.view_transform='AgX'
    bpy.ops.wm.save_as_mainfile(filepath=str(SRC/'foundry.blend'),compress=True)
    for ob in library.objects: ob.location=(0,0,0)
    bpy.ops.export_scene.gltf(filepath=str(OUT/'foundry.glb'),export_format='GLB',
        export_vertex_color='ACTIVE',export_animations=False,export_cameras=False,export_lights=False,
        export_normals=True,export_yup=True,export_texcoords=True,export_extras=False)
    print('Foundry kit complete.',round(time.time()-start,1),'sec')
hangar()
exterior()
export()
