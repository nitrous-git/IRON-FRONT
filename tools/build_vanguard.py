"""ASTRA / original VX-07 Vanguard chassis. Blender 5.x background script.
Design space is metres, Y up, pilot faces +Z. Every joint has a local origin.
The saved .blend retains named parts, material slots and the articulation tree.
"""
import bpy, bmesh, math, random, time
from math import cos,sin,pi,tau
from mathutils import Vector as V, Euler, Matrix
from mathutils.bvhtree import BVHTree
from pathlib import Path
root=Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0
random.seed(79)
start=time.time()
def paint(name,hex,metal=.6,rough=.38,lit=0):
    m=bpy.data.materials.new(name)
    rgb=tuple((int(hex[i:i+2],16)/255)**2.2 for i in (0,2,4))
    m.diffuse_color=(*rgb,1);m.use_nodes=True
    bs=m.node_tree.nodes.get('Principled BSDF').inputs
    bs['Base Color'].default_value=m.diffuse_color
    bs['Metallic'].default_value=metal;bs['Roughness'].default_value=rough
    if lit:
        bs['Emission Color'].default_value=m.diffuse_color
        bs['Emission Strength'].default_value=lit
    return m
red=paint('Vermilion','d83e17',.36)
bright=paint('InternationalOrange','f75a1e',.31)
rust=paint('Lacquer','972b16',.46)
grey=paint('Battleship','56616a',.76,.34)
steel=paint('Exposed','929da4',.89,.27)
edge=paint('Edge','989fa0',.76,.39)
silver=paint('Piston','d3d9db',.97,.18)
bone=paint('Ivory','e5e0c9',.31,.44)
black=paint('Carbon','11161b',.26,.4)
slate=paint('Graphite','313942',.74,.33)
dark=paint('Titanium','21242a',.71,.3)
brass=paint('Anodised','be753a',.76,.4)
gold=paint('Safety','f99b1b',.38,.38)
glass=paint('Optic','073745',.55,.09)
cyan=paint('Arc','45eeff',.22,.1,6)
amber=paint('Lamp','ff6816',.3,.3,5)
mats=list(bpy.data.materials)
parts={}
objects={}
origin={}
def joint(n,pos,parent=None):
    global cur
    cur=n
    origin[n]=V(pos)
    parts[n]=[[],[],[],parent]
def axis(p):
    x,y,z=p
    return V((x,-z,y))
def geom(vs,fs,m,center=(0,0,0),rot=None):
    a,b,c,_=parts[cur]
    i=len(a)
    rot=Euler(rot).to_matrix() if type(rot)==tuple else rot
    a.extend([axis((rot@V(v) if rot else V(v))+V(center)-origin[cur]) for v in vs])
    for face in fs:
        b.append([i+j for j in face]);c.append(mats.index(m))
def connect(n,k=2):
    f=[list(reversed(range(n))),list(range(n*(k-1),n*k))]
    for j in range(k-1):
        for i in range(n):
            l=j*n+i;r=j*n+(i+1)%n
            f.append([l,r,r+n,l+n])
    return f
def panel(m,p,poly,depth,taper=1,rot=None,offset=(0,0)):
    # extrude an angular face in Z
    n=len(poly)
    a=[(x,y,-depth/2) for x,y in poly]
    a.extend((x*taper+offset[0],y*taper+offset[1],depth/2) for x,y in poly)
    geom(a,connect(n),m,p,rot)
def rect(w,h,c):
    x=w/2;y=h/2;c=min(x*.93,y*.93,c)
    if c<=0:return [(-x,-y),(x,-y),(x,y),(-x,y)]
    return [(-x+c,-y),(x-c,-y),(x,-y+c),(x,y-c),(x-c,y),(-x+c,y),(-x,y-c),(-x,-y+c)]
def box(m,p,d,c=0,rot=None,taper=1):
    w,h,z=d;panel(m,p,rect(w,h,c),z,taper,rot)
def loft(m,p,layers,rot=None):
    # y, width, depth, chamfer, x and z offsets
    vs=[]
    for y,w,d,c,x,z in layers:
        vs.extend((u+x,y,z-v) for u,v in rect(w,d,max(.001,c)))
    geom(vs,connect(8,len(layers)),m,p,rot)
def drum(m,p,r,d,axis='z',n=16,r2=None):
    rot={'x':(0,pi/2,0),'y':(-pi/2,0,0),'z':None}.get(axis) if type(axis)==str else axis
    vs=[(cos(tau*i/n)*rad,sin(tau*i/n)*rad,z) for z,rad in ((-d/2,r),(d/2,r2 or r)) for i in range(n)]
    geom(vs,connect(n),m,p,rot)
def link(m,p,q,r,n=8,r2=None):
    a,b=V(p),V(q)
    drum(m,(a+b)*.5,r,(b-a).length,V((0,0,1)).rotation_difference((b-a).normalized()).to_matrix(),n,r2)
def hose(m,pts,r,n=8,steps=14):
    vs=[];points=[V(x) for x in pts]
    for i in range(steps+1):
        t=i/steps;u=1-t
        a,b,c,d=points
        p=a*u**3+b*3*u*u*t+c*3*u*t*t+d*t**3
        z=((b-a)*u*u+(c-b)*2*u*t+(d-c)*t*t).normalized()
        if i==0:x=z.orthogonal().normalized()
        y=z.cross(x).normalized();x=y.cross(z)
        vs.extend(p+(x*cos(j*tau/n)+y*sin(j*tau/n))*r for j in range(n))
    geom(vs,connect(n,steps+1),m)
def piston(a,b,r):
    a,b=V(a),V(b)
    for t,u,ratio,m in ((0,1,.67,silver),(0,.58,1,grey),(.01,.13,1.19,dark),(.49,.56,1.14,brass),(.56,.605,.96,black),(.9,1,.98,slate)):
        link(m,a.lerp(b,t),a.lerp(b,u),r*ratio,12)
def bolt(x,y,z,r=.036,s=1):
    drum(black,(x,y,z),r*1.35,.022,'z',10)
    drum(steel,(x,y,z+s*.011),r,.022,'z',6)
    drum(dark,(x,y,z+s*.023),r*.48,.006,'z',6)
def hinge(x,y,z,r,d,s):
    drum(black,(x,y,z),r,d,'x',20)
    for i,(k,w,m) in enumerate(((.95,.065,grey),(.80,.095,dark),(.63,.10,steel),(.54,.13,slate),(.25,.15,black),(.16,.16,brass))):
        drum(m,(x+s*d*.49,y,z),r*k,w*2,'x',16)
    for i in range(6):
        a=i*pi/3
        drum(steel,(x+s*(d*.5+.135),y+sin(a)*r*.42,z+cos(a)*r*.42),r*.062,.027,'x',6)
def grill(x,y,z,w,h,n,angle=.28,side=1):
    box(black,(x,y,z),(w,h,.055),.045)
    for i in range(n):
        box(slate,(x,y+h*((i+.5)/n-.5),z+side*.038),(w*.92,h/n*.53,.085),0,(angle*side,0,0))
def wedges(s,x,y,z,w,h,d,m,poly,rot=None,taper=.93):
    panel(m,(s*x,y,z),[(s*u*w,v*h) for u,v in poly],d,taper,rot)
# --------------------------- lower carriage ---------------------------
joint('Pelvis',(0,3.23,0))
box(dark,(0,3.4,0),(1.95,.85,1.03),.18)
for i in range(5):
    drum([black,steel,slate,dark,grey][i],(0,3.63+i*.123,0),[.72,.64,.69,.65,.81][i],.12,'y',16)
for s in [-1,1]:
    hinge(s*.72,3.2,0,.46,.73,s)
    box(grey,(s*.89,3.33,0),(.59,.55,1.24),.12)
    box(rust,(s*1.02,3.08,.06),(.36,.89,1.06),.1,(0,0,s*.19))
    box(red,(s*.61,3.26,.61),(.65,.52,.24),.09,(0,s*.12,s*.13),.88)
    for k in range(3):box(black,(s*.57,3.12+k*.083,.76),(.34,.044,.035))
    box(slate,(s*.55,3.13,-.59),(.76,.62,.22),.09)
panel(slate,(0,3.13,.73),[(-.43,.42),(.43,.42),(.32,-.24),(0,-.46),(-.32,-.24)],.38,.8)
box(red,(0,3.37,.93),(.63,.28,.077),.06)
for s,side in ((1,'L'),(-1,'R')):
    X=s*.79
    joint('Thigh'+side,(X,3.23,0),'Pelvis')
    link(dark,(X,3.25,0),(X,1.83,.36),.36,12)
    for a in (-1,1):
        piston((X+s*a*.32,2.91,-.28),(X+s*a*.32,1.87,.11),.119)
        box(steel,(X+a*.317,2.38,.16),(.12,1.06,.29),.05,(-.31,0,0))
    box(slate,(X,2.51,.32),(.81,.98,.51),.12,(-.29,0,0),.88)
    box(grey,(X,2.49,.515),(.61,.76,.25),.12,(-.31,0,0))
    for k in range(3):
        box(black,(X,2.43+k*.105,.675-k*.034),(.44,.04,.04))
    hose(black,[(X,2.8,-.39),(X,2.7,-.7),(X,1.88,-.3),(X,1.88,.3)],.085)
    joint('Shin'+side,(X,1.84,.36),'Thigh'+side)
    hinge(X,1.84,.36,.407,.96,s)
    loft(slate,(X,0,0),[(.45,.77,.87,.15,0,0),(1.39,1,.99,.11,0,.03),(1.86,.8,.75,.14,0,.23)])
    loft(red,(X,0,0),[(.57,.64,.55,.1,0,.15),(1.46,1,.72,.15,0,.33),(1.75,.97,.6,.11,0,.4)])
    box(rust,(X,1.29,.69),(.54,.78,.135),.06,(.29,0,0))
    box(red,(X,1.89,.802),(.92,.69,.42),.11,(.28,0,0),.83)
    box(bright,(X,1.96,1.003),(.66,.22,.065),.04,(.28,0,0))
    for a in [-1,1]:
        piston((X+s*.47,1.51,.27*a),(X+s*.36,.59,-.13+a*.26),.08)
        box(grey,(X+a*.38,.95,-.22),(.16,.76,.65),.04,(-.1,0,0))
    box(slate,(X,1.26,-.534),(.71,.81,.44),.14)
    grill(X,1.27,-.77,.55,.55,5,side=-1)
    box(amber,(X,1.61,-.736),(.39,.034,.03))
    for j in range(3):box(dark,(X,.65+j*.109,.49+.039*j),(.59,.048,.085))
    joint('Boot'+side,(X,.52,0),'Shin'+side)
    hinge(X,.53,0,.277,.93,s)
    for k,m in enumerate([black,grey,slate]):
        loft(m,(X,0,0),[(k*.112,1.19,1.88,.21,0,.15),((k+1)*.112,1.17,1.88,.22,0,.15)])
    for a in [-1,1]:
        loft(grey,(X+a*.28,0,0),[(.31,.53,.91,.1,0,.62),(.59,.47,.64,.11,0,.5)])
        box(red,(X+a*.281,.459,.864),(.49,.119,.509),.06,(.39,0,0))
        box(slate,(X+a*.32,.4,-.492),(.41,.36,.52),.055)
    for k in range(8):
        box(black,(X,.115,-.63+k*.22),(1.23,.146,.11))
    # Cantilevered knee shrouds and a real two-part telescopic ram. The rod
    # origins sit on their respective trunnions and point down local +Z.
    cur='Thigh'+side
    drum(grey,(s*1.208,2.61,-.322),.164,.38,'x',12)
    box(dark,(X,2.36,-.327),(.62,.75,.27),.114)
    for k in range(4):box(grey,(X,2.163+.121*k,-.476),(.53,.053,.069))
    joint('Servo'+side,(s*1.326,2.61,-.322),'Thigh'+side)
    drum(slate,(s*1.326,2.61,-.322),.136,.26,'x',12)
    drum(brass,(s*1.326,2.61,-.012),.119,.57,'z',12)
    for z in [-.197,.216]:drum(black,(s*1.326,2.61,z),.136,.099,'z',12)
    cur='Shin'+side
    drum(slate,(s*1.224,1.365,-.448),.164,.423,'x',12)
    box(dark,(s*.771,1.167,-.525),(.839,.983,.49),.128)
    grill(X,1.24,-.792,.57,.522,5,side=-1)
    for k in [-1,1]:
        box(red,(X+k*.341,1.16,-.714),(.136,.96,.251),.04,(.097,0,0))
    box(amber,(X,1.629,-.788),(.329,.045,.059))
    for a in [-1,1]:
        bolt(X+.297*a,1.773,.989,.041)
    box(slate,(X,1.682,.976),(.42,.089,.123),.022)
    box(grey,(X,1.734,1.054),(.26,.064,.037),.011)
    joint('Rod'+side,(s*1.326,1.365,-.448),'Shin'+side)
    drum(brass,(s*1.326,1.365,-.448),.118,.241,'x',12)
    drum(silver,(s*1.326,1.365,.048),.078,.96,'z',12)
    drum(black,(s*1.326,1.365,-.273),.099,.136,'z',12)

# --------------------------- reactor + breastplate ---------------------------
joint('Torso',(0,3.94,0),'Pelvis')
loft(dark,(0,0,0),[(3.96,1.43,1.24,.27,0,0),(4.76,2.26,1.8,.28,0,.045),(5.58,3.03,1.82,.36,0,0),(6.04,2.31,1.51,.16,0,0)])
for i in range(4):
    w=1.31+i*.13
    box(black,(0,4.08+i*.185,.713+.078*i),(w,.16,.34),.062)
    box(grey,(0,4.11+i*.185,.886+.078*i),(w*.91,.096,.134),.024)
    box(slate,(0,4.06+i*.182,-.734-i*.05),(1.75,.117,.2),.025)
for s in [-1,1]:
    piston((s*.66,3.99,.307),(s*1.24,4.97,.69),.142)
    piston((s*.77,4.04,-.29),(s*1.05,5.34,-.745),.104)
    for i in range(3):
        hose([black,brass,black][i],[(s*.61,4.18,-.16+i*.18),(s*1.17,4.28,.04+i*.15),(s*1.53,4.3,.68+i*.14),(s*1.22,5.09,.48+i*.14)],.064)
    # Raked layered side skirts
    wing=[(-.52,.19),(-.21,.5),(.33,.5),(.5,.3),(.34,-.4),(-.15,-.52),(-.46,-.23)]
    wedges(s,1.033,4.98,.66,1.08,1.25,.843,slate,wing,(.19,s*.31,0))
    wedges(s,1.057,5.04,.788,1.08,1.18,.786,rust,wing,(.19,s*.31,0))
    wedges(s,1.104,4.99,.948,.983,1.11,.634,red,wing,(.19,s*.31,0))
    # stepped intakes on both sides of the cockpit
    box(dark,(s*.916,5.435,1.133),(.792,.754,.524),.102,(-.201,s*.286,0),.83)
    for k in range(5):
        box(grey,(s*.92,5.245+.091*k,1.454-.02*k),(.513,.039,.092),.009,(-.495,s*.294,0))
    box(amber,(s*.93,5.091,1.406),(.352,.034,.06),.007,(-.2,s*.28,0))
    chest=[(-.5,-.14),(-.42,.32),(-.21,.54),(.35,.42),(.55,-.17),(.33,-.52),(-.23,-.34)]
    wedges(s,.945,5.932,.765,1.17,.77,1.03,dark,chest,(-.34,s*.32,0))
    wedges(s,.976,6.028,.878,1.114,.691,1.068,red,chest,(-.34,s*.32,0))
    wedges(s,1.05,6.083,1.053,1.133,.617,.871,bright,chest,(-.34,s*.32,0))
    # Recessed front fasteners and removable intake doors, laid out in
    # the same inclined plane as the two upper glacis plates.
    base=V((s*1.05,6.083,1.053))
    rot=Euler((-.34,s*.32,0)).to_matrix()
    def onplate(dx,dy,dz):return base+rot@V((s*dx,dy,dz))
    box(rust,onplate(.091,-.048,.438),(.609,.197,.038),.042,rot)
    box(dark,onplate(.091,-.048,.456),(.526,.126,.026),.024,rot)
    for j in range(6):
        box(grey,onplate(-.091+j*.073,-.048,.478),(.034,.088,.039),.006,rot)
    for x in [-.277,.371]:
        drum(black,onplate(x,.041,.45),.034,.022,rot,8)
        drum(steel,onplate(x,.041,.466),.021,.019,rot,6)
    for k in range(3):
        box(bone,onplate(-.335+k*.074,.132,.445),(.047,.07,.021),.004,rot)
    hose(black,[(s*.318,4.817,1.14),(s*.369,4.432,1.21),(s*.789,4.266,1.06),(s*.881,4.835,.925)],.086)
    piston((s*.92,4.725,1.153),(s*.556,4.204,.98),.094)
    box(dark,(s*1.036,4.828,1.246),(.377,.18,.119),.042,(.19,s*.31,-s*.226))
    for k in [-1,1]:
        bolt(s*(1.04+k*.103),4.826-.023*k,1.324-.031*k,.038)
    for k in range(2):
        bolt(s*(.62+.695*k),5.91,1.634-k*.23,.036)
    # collar guards
    box(grey,(s*.947,6.108,-.04),(.399,.623,1.54),.1,(-.03,0,-s*.22))
    box(slate,(s*.896,6.21,.051),(.297,.642,1.493),.088,(-.08,0,-s*.22))
    for z in [-.4,-.08,.24]:
        box(black,(s*.98,6.536,z),(.17,.043,.18),.02)
    hinge(s*1.539,5.697,0,.576,.934,s)
panel(slate,(0,5.452,1.12),[(-.679,.531),(.679,.531),(.534,-.11),(.31,-.65),(-.31,-.65),(-.534,-.11)],.739,.88,(-.19,0,0))
panel(red,(0,5.464,1.329),[(-.589,.54),(.589,.54),(.441,-.055),(.25,-.546),(-.25,-.546),(-.441,-.055)],.554,.88,(-.223,0,0))
box(dark,(0,5.383,1.636),(.542,.433,.072),.085,(-.223,0,0))
drum(steel,(0,5.41,1.684),.179,.052,(-.223,0,0),12)
drum(black,(0,5.41,1.72),.146,.047,(-.223,0,0),12)
drum(glass,(0,5.413,1.75),.114,.021,(-.223,0,0))
drum(cyan,(0,5.416,1.765),.06,.017,(-.223,0,0))
box(slate,(0,6.046,1.191),(1.289,.38,.67),.098,(-.453,0,0),.85)
box(red,(0,6.124,1.329),(1.087,.214,.524),.066,(-.453,0,0))
for s in [-1,1]:
    bolt(s*.38,5.666,1.585,.05)
    box(bone,(s*.286,5.835,1.552),(.345,.054,.029),.01,(-.223,0,0))
    box(black,(s*.403,5.168,1.656),(.054,.118,.033))
# --------------------------- back engines ---------------------------
box(grey,(0,5.441,-1.094),(1.757,2.046,.631),.197)
box(slate,(0,5.527,-1.42),(1.33,2.037,.544),.152)
box(red,(0,5.712,-1.695),(1.066,1.469,.453),.112)
grill(0,5.474,-1.94,.835,.565,5,side=-1)
for k in range(3):
    box(cyan,(0,5.929+k*.144,-1.935),(.702-.105*k,.073,.052),.019)
for s in [-1,1]:
    box(black,(s*.51,5.784,-1.921),(.143,1.39,.16),.052)
    box(steel,(s*.523,5.784,-1.977),(.099,1.12,.125),.023)
    for k in range(4):
        box(slate,(s*.51,5.274+k*.336,-1.989),(.184,.112,.14),.021)
        bolt(s*.51,5.274+k*.336,-2.051,.028,-1)
    piston((s*.675,4.63,-1.74),(s*.675,6.28,-1.551),.13)
    hose(black,[(s*.69,6.109,-1.718),(s*.667,6.928,-1.784),(s*.958,6.999,-.766),(s*.832,6.33,-.35)],.077)
for s in [-1,1]:
    for k in range(3):
        hose([brass,black,grey][k],[(s*.41,4.81,-1.502),(s*.585,3.805+k*.08,-1.678),(s*1.104,4.21,-1.424),(s*1.232,5.275,-1.133)],.066)
    box(dark,(s*1.17,5.63,-1.105),(.965,2.32,.879),.188)
    box(red,(s*1.226,5.989,-1.372),(1.036,1.516,.726),.14)
    box(slate,(s*1.217,6.197,-1.74),(.788,.695,.223),.096)
    grill(s*1.217,6.181,-1.857,.611,.48,4,-.35,-1)
    box(bone,(s*1.227,6.629,-1.721),(.659,.108,.043))
    box(amber,(s*1.217,5.785,-1.817),(.41,.045,.041))
    for i in [-1,1]:
        for k in [-1,1]:bolt(s*1.217+i*.337,6.189+.285*k,-1.856,.029,-1)
    box(grey,(s*1.724,5.908,-1.37),(.166,1.461,.779),.054,(.072,0,0))
    for k in range(5):
        box(slate,(s*1.817,5.584+k*.19,-1.458),(.081,.083,.552),.027)
    for i in range(2):
        x=s*(1.05+i*.333)
        drum(black,(x,6.82,-1.411),.125,.277,'y',10)
        drum(grey,(x,6.966,-1.411),.162,.086,'y',10)
    joint('Vector'+('L' if s==1 else 'R'),(s*1.208,5.211,-1.364),'Torso')
    for k,(m,r,d,z) in enumerate([(black,.548,.84,-1.512),(steel,.504,.2,-1.895),(dark,.527,.157,-2.073),(grey,.464,.109,-2.185),(black,.404,.103,-2.247),(cyan,.326,.058,-2.305),(glass,.224,.046,-2.362),(cyan,.125,.043,-2.391)]):
        drum(m,(s*1.208,5.211,z),r,d,'z',20)
    for i in range(12):
        a=i*tau/12
        box(slate,(s*1.208+.47*cos(a),5.211+.47*sin(a),-2.116),(.124,.189,.492),.023,(0,0,a))
        box(steel,(s*1.208+.464*cos(a),5.211+.464*sin(a),-2.383),(.085,.123,.06),.014,(0,0,a))
        box(dark,(s*1.208+.341*cos(a),5.211+.341*sin(a),-2.352),(.141,.035,.182),.005,(0,0,a))
    for i in [-1,1]:
        box(grey,(s*1.208+.51*i,5.191,-1.964),(.166,.676,.566),.066)
        box(red,(s*1.208+.524*i,5.17,-2.25),(.154,.554,.281),.03)
    drum(dark,(s*1.208,4.689,-1.512),.378,.503,'y',12,.296)
    drum(steel,(s*1.208,4.434,-1.512),.38,.128,'y',12)
    drum(cyan,(s*1.208,4.35,-1.512),.322,.069,'y',12)
    cur='Torso'
# --------------------------- helmet ---------------------------
joint('Head',(0,6.135,.193),'Torso')
drum(steel,(0,6.191,.21),.462,.34,'y',18)
loft(dark,(0,0,0),[(6.17,.84,.9,.175,0,.405),(6.425,1.213,1.394,.248,0,.37),(6.93,1.18,1.167,.173,0,.327),(7.097,.879,.923,.154,0,.33)])
# Jaw and brow
box(black,(0,6.634,1.003),(1.304,.497,.436),.069,(-.065,0,0),.808)
box(glass,(0,6.73,1.211),(1.078,.244,.12),.046,(-.113,0,0),.933)
box(cyan,(0,6.719,1.295),(.918,.067,.054),.032)
for x in [-.374,-.291,.283,.366]:
    box(dark,(x,6.716,1.324),(.024,.116,.015))
box(cyan,(-.128,6.704,1.323),(.266,.105,.037),.018)
for s in [-1,1]:
    box(grey,(s*.524,6.595,1.034),(.232,.605,.402),.056,(.058,s*.659,s*-.229))
    box(red,(s*.586,6.544,.849),(.196,.624,.504),.039,(.182,s*.405,s*-.304))
    hinge(s*.619,6.635,.289,.32,.173,s)
    box(red,(s*.716,6.665,.548),(.181,.57,.268),.053,(-.174,0,0))
    box(steel,(s*.748,6.716,.552),(.203,.071,.264),.019)
    for j in range(2):
        hose(black,[(s*.628,6.591,.193-j*.105),(s*.877,6.441,-.084),(s*.478,6.281,-.487),(s*.332,6.034,-.439)],.047)
    bolt(s*.467,6.564,1.244,.035)
loft(red,(0,0,0),[(6.84,1.482,1.671,.294,0,.427),(7.045,1.419,1.518,.158,0,.362),(7.243,.926,1.141,.121,0,.32)])
panel(bright,(0,6.996,1.166),[(-.712,-.092),(-.53,.112),(.53,.112),(.712,-.092),(.477,-.17),(-.477,-.17)],.301,.93,(-.453,0,0))
box(slate,(0,7.18,.418),(.433,.209,1.043),.041,(.054,0,0))
for s in [-1,1]:
    bolt(s*.422,6.965,1.348,.033)
    box(dark,(s*.266,7.012,1.326),(.131,.066,.069),.012,(-.453,0,0))
    box(steel,(s*.256,7.019,1.357),(.079,.024,.022),.003,(-.453,0,0))
    box(slate,(s*.512,6.771,1.243),(.154,.106,.094),.019)
box(grey,(0,7.167,.86),(.488,.21,.279),.052,(-.251,0,0))
box(black,(0,7.178,.997),(.342,.113,.093),.029)
box(cyan,(0,7.178,1.054),(.216,.04,.047))
panel(slate,(0,6.333,1.038),[(-.42,.23),(.42,.23),(.219,-.194),(-.219,-.194)],.484,.847,(.127,0,0))
box(dark,(0,6.398,1.291),(.404,.244,.134),.063,(.12,0,0))
for x in range(-2,3):box(grey,(x*.063,6.405,1.374),(.034,.142,.053),.009,(.14,0,0))
for k in range(2):
    x=.644+k*.116;h=1.114-k*.44
    drum(slate,(x,7.044,.16-k*.254),.053,.501,'y',8)
    drum(steel,(x,7.267,.16-k*.254),.044,.184,'y',8)
    link(dark,(x,7.302,.16-k*.254),(x+.059,7.24+h,.011-k*.235),.023,8,.013)

# --------------------------- shoulder assemblies ---------------------------
for s,side in ((1,'L'),(-1,'R')):
    joint('Mantle'+side,(s*1.95,5.782,0),'Torso')
    box(black,(s*2.141,5.857,-.022),(1.474,1.518,1.725),.293)
    silhouette=[(-.56,.118),(-.309,.512),(.326,.452),(.566,.186),(.48,-.409),(.24,-.515),(-.489,-.378)]
    wedges(s,2.151,5.982,.004,1.689,1.68,2.073,slate,silhouette,(.022,s*.095,0))
    wedges(s,2.151,6.076,.033,1.651,1.588,2.151,rust,silhouette,(.022,s*.095,0))
    # Large asymmetric racing pauldron
    front=[(-.543,.192),(-.315,.49),(.338,.456),(.534,.253),(.446,-.286),(.285,-.455),(-.492,-.326)]
    wedges(s,2.197,6.141,.389,1.615,1.579,1.544,red if s==1 else grey,front,(-.023,s*.091,0))
    cap=[(-.524,-.067),(-.28,.522),(.248,.502),(.54,-.117),(.475,-.489),(-.501,-.359)]
    wedges(s,2.178,6.712,.071,1.52,.584,1.733,bright if s==1 else red,cap,(-.016,s*.089,0))
    box(grey,(s*2.269,6.986,-.147),(.594,.081,1.06),.028,(0,s*.091,0))
    for j in range(7):
        box(black,(s*2.279,7.036,-.536+j*.126),(.445,.039,.067))
    # Thick seam and side rib
    box(dark,(s*2.963,5.96,-.006),(.223,1.461,1.79),.064,(0,0,-s*.154))
    box(red,(s*3.019,5.964,-.083),(.258,1.329,1.702),.091,(0,0,-s*.157))
    box(slate,(s*3.135,5.777,-.096),(.177,.73,1.392),.076,(0,0,-s*.13))
    for k in range(6):
        box(black,(s*3.212,5.833,-.631+k*.206),(.041,.484,.123),0,(.278,0,-s*.13))
    box(steel,(s*3.107,6.317,0),(.129,.053,1.204),.017)
    for a in [-1,1]:
        for b in [-1,1]:bolt(s*(2.267+.556*a),6.187+.425*b,1.174-a*.054+.011*b,.042)
    box(dark,(s*2.298,5.497,1.142),(1.235,.239,.277),.056,(-.036,s*.091,-s*.055))
    for j in range(7):
        box(grey,(s*(1.838+j*.142),5.522-.009*j,1.313-.012*j),(.064,.144,.082),.015,(0,s*.091,-s*.21))
    box(black,(s*1.893,6.672,1.207),(.508,.139,.089),.033,(0,s*.091,0))
    box(amber,(s*1.893,6.676,1.264),(.341,.034,.043),.012,(0,s*.091,0))
    for k in range(6):
        box(slate,(s*(2.413+k*.06),6.642,1.154-k*.006),(.034,.117,.052),.009,(0,s*.091,-s*.373))
    for y in [5.917,6.387]:
        box(dark,(s*2.858,y,1.136),(.118,.23,.104),.032,(0,s*.091,0))
        box(steel,(s*2.859,y,1.197),(.041,.105,.027),.007,(0,s*.091,0))
    for k in range(3):
        box(black,(s*1.541,6.113+k*.111,1.211),(.174,.038,.069),.008,(0,s*.091,0))
    box(dark,(s*3.121,6.323,-.081),(.216,.335,1.573),.047,(0,0,-s*.11))
    for a in [-1,1]:
        drum(steel,(s*3.217,6.327,a*.607),.056,.075,'x',8)
    box(slate,(s*2.962,5.969,.826),(.307,1.118,.255),.087,(0,0,-s*.099))
    for a in [-1,1]:bolt(s*(2.967+.037*a),5.934+a*.384,.967,.063)
    # Maintenance handle and lifting points
    for k in [-1,1]:
        box(black,(s*2.555,6.948,.613*k),(.316,.074,.233),.033)
        link(steel,(s*2.557,6.959,.606*k),(s*2.557,7.113,.497*k),.047)
    link(grey,(s*2.557,7.113,-.497),(s*2.557,7.113,.497),.046)
    # rear plates
    box(red,(s*2.122,6.042,-1.026),(1.502,1.342,.335),.171,(0,-s*.138,0),.924)
    grill(s*2.1,5.907,-1.26,1.032,.49,4,side=-1)
    for k in [-1,1]:
        box(dark,(s*2.729,6.008,-1.137),(.21,.988,.201),.069,(0,0,-s*.18))
        bolt(s*(2.729+k*.057),6.008+k*.328,-1.246,.055,-1)
    box(grey,(s*2.298,6.773,-.893),(.893,.114,.49),.04)
    box(amber,(s*2.391,6.774,-1.146),(.397,.05,.052))
    for j in range(5):
        box(dark,(s*2.12+.188*(j-2),5.481,-1.234),(.119,.195,.097),.016)
    piston((s*2.418,5.35,-.864),(s*2.436,4.635,-.479),.106)
    for j in range(3):
        box(bone,(s*(1.72+j*.139),6.397,-1.249),(.076,.315,.077),.014,(0,0,-.322))
    for k in range(2):
        hose(black,[(s*2.79,5.48,-.65+k*.19),(s*2.761,4.971,-1.35+k*.189),(s*2.29,4.601,-1.05),(s*2.29,4.49,-.22)],.067)
    joint('Upper'+side,(s*2.092,5.782,0),'Torso')
    drum(black,(s*2.278,4.972,0),.398,1.734,'y')
    for a in [-1,1]:
        piston((s*2.551,5.307,a*.32),(s*2.516,4.217,a*.236),.105)
    for i in range(6):
        drum([grey,black,steel,dark,grey,slate][i],(s*2.249,4.509+i*.127,0),.433+i*.022,.111,'y',12)
    box(slate,(s*2.251,4.783,.367),(.756,.965,.485),.114)
    box(grey,(s*2.228,4.917,.544),(.556,.667,.289),.084)
    for j in range(3):box(black,(s*2.265,4.797+j*.121,.706),(.348,.055,.073))
    hose(brass,[(s*1.95,5.121,.365),(s*1.61,4.624,.454),(s*1.79,4.317,.223),(s*1.832,4.133,.076)],.064)
    joint('Arm'+side,(s*2.271,4.151,.03),'Upper'+side)
    hinge(s*2.273,4.15,.023,.478,1.063,s)
    box(dark,(s*2.271,4.149,.819),(1.054,1.157,1.643),.184)
    box(grey,(s*2.259,4.113,1.493),(1.089,1.11,.312),.164)
    box(red,(s*2.302,4.64,.881),(.934,.359,1.615),.094)
    box(slate,(s*2.299,4.816,.853),(.571,.145,1.14),.049)
    for j in range(5):
        box(black,(s*2.312,4.883,.527+j*.152),(.4,.075,.066))
        box(steel,(s*2.826,4.024,.598+j*.179),(.073,.693,.082),.018,(-.158,0,0))
    box(red,(s*2.85,4.293,.825),(.161,.412,1.216),.066)
    box(rust,(s*2.79,3.793,.981),(.221,.342,1.39),.055)
    for j in range(4):
        drum(steel,(s*2.956,4.271,.383+j*.293),.037,.062,'x',8)
    if s==1:
        # Left manipulator, articulated digits fold around the palm
        drum(slate,(2.26,4.148,1.763),.413,.428,'z',12)
        box(dark,(2.335,4.123,2.153),(.545,.91,.61),.126)
        box(grey,(2.59,4.134,2.171),(.187,.796,.573),.05)
        for j in range(4):
            y=3.766+j*.225
            box(slate,(2.275,y,2.496),(.455,.195,.302),.045,(0,-.226,0))
            box(grey,(1.977,y,2.511),(.35,.197,.249),.032,(0,-.48,0))
            drum(steel,(2.265,y,2.649),.066,.042,'z',8)
        box(slate,(1.941,4.397,2.24),(.301,.378,.517),.086,(0,.324,0))
    else:
        # rotary accelerator
        for k,(r,z,d,m) in enumerate([(.63,1.437,.444,slate),(.684,1.563,.097,grey),(.653,1.729,.091,steel),(.591,1.883,.29,dark),(.504,2.011,.171,brass)]):
            drum(m,(-2.271,4.151,z),r,d,'z',16)
        drum(slate,(-2.94,4.113,.786),.608,.549,'x')
        for j in range(15):
            a=j*tau/15
            box(grey,(-2.941,4.113+.601*cos(a),.786+.601*sin(a)),(.511,.101,.147),.018,(a,0,0))
        joint('Rotor',(-2.271,4.151,1.883),'ArmR')
        for k,(z,d,r,m) in enumerate([(2.133,.174,.521,grey),(2.339,.115,.532,slate),(3.523,.191,.533,dark),(3.667,.083,.528,grey),(4.149,.21,.546,slate),(4.261,.062,.524,steel)]):
            drum(m,(-2.271,4.151,z),r,d,'z',18)
        for i in range(6):
            a=i*tau/6;x=-2.271+.347*cos(a);y=4.151+.347*sin(a)
            drum(grey,(x,y,3.238),.129,2.428,'z',12)
            for z in [2.534,3.417,3.824,4.357]:
                drum(dark,(x,y,z),.153,.113,'z',12)
            drum(black,(x,y,4.458),.095,.012,'z',12)
        drum(slate,(-2.271,4.151,3.247),.147,2.326,'z',10)
# --------------------------- guided munitions rack ---------------------------
joint('Rack',(-1.733,6.479,-.847),'Torso')
box(slate,(-1.814,6.872,-.885),(.639,1.186,.64),.103)
box(dark,(-1.919,7.286,-.591),(1.728,1.119,1.996),.153)
box(grey,(-1.919,7.302,.247),(1.809,1.175,.384),.142)
box(black,(-1.919,7.302,.435),(1.698,1.087,.099),.097)
box(red,(-1.919,7.849,-.614),(1.733,.195,1.919),.078)
box(slate,(-1.919,7.951,-.625),(.829,.07,1.393),.013)
for i in range(3):
    for j in range(2):
        x=-2.451+i*.528;y=7.053+j*.496
        for r,z,m in [(.233,.486,steel),(.206,.503,dark),(.173,.517,black),(.124,.536,rust),(.086,.563,red)]:
            drum(m,(x,y,z),r,.04,'z',12)
        bolt(x,y,.603,.029)
for k in [-1,1]:box(slate,(-1.919+.842*k,7.298,-.601),(.176,.922,1.51),.06)
grill(-1.912,7.346,-1.605,1.334,.654,5,side=-1)
for s in [-1,1]:
    x=-1.919+s*.71
    box(grey,(x,7.287,-1.586),(.195,1.05,.202),.047)
    for i in [-1,1]:
        bolt(x,7.273+i*.372,-1.699,.052,-1)
        box(steel,(-1.919+s*.956,7.282,-.56+i*.626),(.123,.995,.152),.021)
    for k in range(5):
        box(black,(-1.919+s*.958,7.297,-.946+.198*k),(.11,.633,.122),.033,(.186,0,0))
    box(amber,(-1.919+s*.419,6.879,-1.624),(.287,.054,.057),.018)
for k in range(7):
    box(grey,(-1.919,8.021,-1.14+k*.174),(.604,.081,.095),.027)

# --------------------------- Bevel, unwrap and bake ---------------------------
tot=0
for name,(vs,faces,indices,parent) in parts.items():
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vs,[],faces)
    for m in mats:mesh.materials.append(m)
    mesh.polygons.foreach_set('material_index',indices)
    bm=bmesh.new();bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    # One reflective chamfer and the scraped metal edge surrounding every major plate.
    edges=[e for e in bm.edges if e.calc_length()>.14 and e.calc_face_angle(0)>.64 and min(f.calc_area() for f in e.link_faces)>.017]
    if edges:
        bmesh.ops.bevel(bm,geom=edges,offset=.017,segments=1,material=mats.index(edge),clamp_overlap=False)
    bmesh.ops.triangulate(bm,faces=[f for f in bm.faces if len(f.verts)>4])
    bm.to_mesh(mesh);bm.free()
    o=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(o);objects[name]=o
    if parent:o.parent=objects[parent]
    o.location=axis(origin[name]-origin[parent] if parent else origin[name])
    tot+=len(mesh.vertices)
print('Chassis vertices:',tot,flush=True)
bpy.context.view_layer.update()
points=[];polys=[]
for o in objects.values():
    base=len(points)
    points.extend([o.matrix_world@v.co for v in o.data.vertices])
    polys.extend([[v+base for v in p.vertices] for p in o.data.polygons])
tree=BVHTree.FromPolygons(points,polys)
rays=[V((cos(i*2.39996)*((1-((i+.5)/20)**2)**.5),sin(i*2.39996)*((1-((i+.5)/20)**2)**.5),(i+.5)/20)) for i in range(20)]
for name,o in objects.items():
    m=o.data
    cols=m.color_attributes.new(name='Occlusion',type='BYTE_COLOR',domain='POINT')
    for i,v in enumerate(m.vertices):
        n=v.normal.normalized();a=o.matrix_world@v.co+n*.019
        q=n.to_track_quat('Z','Y')
        occ=0
        for direction in rays:
            dist=tree.ray_cast(a,q@direction,1.17)[3]
            if dist!=None:occ+=1-dist*.84
        k=max(.135,1-occ*.049)**1.38
        cols.data[i].color=(k,k,k,1)
    uv=m.uv_layers.new(name='Paint')
    for p in m.polygons:
        x,y,z=map(abs,p.normal);axis1,axis2=((1,2) if x>max(y,z) else ((0,2) if y>z else (0,1)))
        for j in p.loop_indices:
            pos=o.matrix_world@m.vertices[m.loops[j].vertex_index].co
            uv.data[j].uv=(pos[axis1]*.573,pos[axis2]*.573)
    m.update()
print('AO elapsed',round(time.time()-start,2),flush=True)
bpy.ops.wm.save_as_mainfile(filepath=str(root/'source/vanguard.blend'),compress=True)
bpy.ops.export_scene.gltf(filepath=str(root/'web/public/vanguard.glb'),export_format='GLB',export_animations=False,export_vertex_color='ACTIVE',export_all_vertex_colors=True,export_yup=True)
print('Vanguard ready',time.time()-start)
