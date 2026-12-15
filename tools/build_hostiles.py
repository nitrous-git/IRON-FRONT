"""Create the four articulated hostile machines.
Run: blender --background --factory-startup --python tools/build_hostiles.py
The saved .blend has individually pivoted assemblies and material IDs. For
runtime, material parameters, bent-edge wear and local occlusion are packed
per corner, so each moving assembly costs one draw.
"""
import bpy
from math import sin, cos, pi, tau, sqrt
from mathutils import Vector as V, Matrix, Euler
from mathutils.bvhtree import BVHTree
from pathlib import Path
import random
import sys
from dataclasses import dataclass

root = Path(__file__).resolve().parents[1]
public = root / "web" / "public"
public.mkdir(exist_ok=True, parents=True)
source = root / "source"
source.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
random.seed(85542)
O = (0, 0, 0)
X = (pi / 2, 0, 0)
Y = (0, pi / 2, 0)
I = Matrix.Identity(3)
VZ = V((0, 0, 1))
parts = {}
actors = {}


@dataclass
class Paint:
    name: str
    color: int      # sRGB
    metal: float
    rough: float
    emit: float = 0

    def __post_init__(self):
        rgb = [(self.color >> i & 255) / 255 for i in (16, 8, 0)]
        self.rgb = tuple((v / 12.92 if v < .04045 else ((v + .055) / 1.055)**2.4) for v in rgb)
        m = self.bsdf = bpy.data.materials.new(self.name)
        self.slot = len(palette)
        palette.append(self)
        m.diffuse_color = (*self.rgb, 1)
        m.metallic, m.roughness = self.metal, self.rough
        m.use_nodes = True
        p = m.node_tree.nodes.get("Principled BSDF").inputs
        p['Base Color'].default_value = (*self.rgb, 1)
        p['Metallic'].default_value = self.metal
        p['Roughness'].default_value = self.rough
        p['Emission Color'].default_value = (*self.rgb, 1)
        p['Emission Strength'].default_value = self.emit


palette = []
bone = Paint("Ceramite | chalk", 0xc8c4b6, .41, .43)
ash = Paint("Ceramite | ash", 0x777974, .57, .38)
black = Paint("Vulcanized polymer", 0x131417, .07, .52)
void = Paint("Intake black", 0x07090c, .2, .83)
frame = Paint("Heat-treated gunmetal", 0x373a41, .74, .37)
iron = Paint("Hammered iron", 0x555a5c, .65, .34)
slate = Paint("Anodized shroud", 0x292c31, .52, .43)
steel = Paint("Exposed tracks", 0xa9a59f, .83, .31)
chrome = Paint("Piston shafts", 0xc4c4c5, .95, .16)
rust = Paint("Oxide primer", 0x932519, .5, .51)
red = Paint("Oxblood", 0xc4351d, .36, .33)
yellow = Paint("Caution paint", 0xffab18, .35, .43)
hot = Paint("Actinic | lip", 0xff2610, .08, .28, 4.0)
eye = Paint("Actinic | core", 0xff4930, .08, .24, 18)
fire = Paint("Actinic | flare", 0xffb382, .05, .19, 12)
coals = Paint("Actinic | embers", 0xff200c, .19, .41, 1.4)
sun = Paint("Signal", 0xff710e, .18, .32, 3.7)


def bvec(v):
    return v[0], -v[2], v[1]


def rot(r):
    return r if type(r) is Matrix else Euler(r).to_matrix()


def axis(v):
    return VZ.rotation_difference(V(v).normalized()).to_matrix()


def rotate(a, x, y=0):
    return x*cos(a)-y*sin(a), x*sin(a)+y*cos(a)


class Part:
    """Rigid mechanical joint. All modeling operations are in bind-pose
    game coordinates (x right, y up, z forward)."""
    def __init__(self, name, parent=None, pivot=O):
        if parent is None:
            self.prefix = name
            self.collection = bpy.data.collections.new(name)
            bpy.context.scene.collection.children.link(self.collection)
            actors[name] = self
        else:
            self.prefix = parent.prefix
            name = self.prefix + '_' + name
            self.collection = parent.collection
        assert name not in parts
        self.name = name
        self.pivot = V(pivot)
        self.parent = parent
        parts[name] = self
        self.verts, self.faces, self.coats = [], [], []

    def face(self, ids, mat, shade=1):
        self.faces.append(tuple(ids))
        self.coats.append((mat, shade))

    def stack(self, p, sections, mat, r=O, caps=True, loop=False, bands=None):
        m, v = rot(r), V(p)
        strips = []
        for section in sections:
            ids = []
            for q in section:
                ids.append(len(self.verts))
                self.verts.append(m @ V(q) + v)
            strips.append(ids)
        shade = random.uniform(.87, 1.05)
        if caps:
            self.face(reversed(strips[0]), mat, shade)
            self.face(strips[-1], mat, shade)
        if loop:
            strips.append(strips[0])
        for i, (a, b) in enumerate(zip(strips, strips[1:])):
            col, value = bands[i] if bands else (mat, 1)
            for j in range(len(a)):
                self.face((a[j-1], a[j], b[j], b[j-1]), col, shade*value)

    def shell(self, p, size, mat, c=.15, b=0, r=O, taper=(1, 1), shift=(0, 0)):
        """Clipped-corner extrusion with bevels, slant and taper."""
        w, h, d = size
        d *= .5
        b = min(b, d*.45, w*.18, h*.18)
        w, h = w*.5, h*.5
        def section(z, t, inset=0):
            a, f = w*t[0]-inset, h*t[1]-inset
            x, y = ((s*(z/d+1)*.5) for s in shift)
            if c == 0:
                return [(x+u, y+v, z) for u, v in ((-a, -f), (a, -f), (a, f), (-a, f))]
            cut = min(a, f) * min(c, .98)
            return [(x+u, y+v, z) for u, v in ((-a+cut, -f), (a-cut, -f), (a, -f+cut),
                (a, f-cut), (a-cut, f), (-a+cut, f), (-a, f-cut), (-a, -f+cut))]
        if b:
            self.stack(p, [section(-d, (1, 1), b), section(-d+b, (1, 1)),
                section(d-b, taper), section(d, taper, b)], mat, r,
                bands=[(mat, 1.45), (mat, 1), (mat, 1.45)])
        else:
            self.stack(p, [section(-d, (1, 1)), section(d, taper)], mat, r)

    def disc(self, p, radius, depth, mat, r=O, n=12, end=None, hole=None, angle=0, inner=None):
        def section(rad, z):
            return [(rad*cos(angle+tau*i/n), rad*sin(angle+tau*i/n), z) for i in range(n)]
        a = section(radius, -depth*.5)
        b = section(end or radius, depth*.5)
        if hole:
            self.stack(p, [a, b, section(hole, depth*.5), section(hole, -depth*.5)],
                mat, r, caps=False, loop=True, bands=[(mat, .94), (mat, 1.15), (inner or mat, .57), (mat, 1)])
        else:
            self.stack(p, [a, b], mat, r)

    def rod(self, a, b, radius, mat, n=8, end=None):
        v, w = V(a), V(b)
        self.disc((v+w)*.5, radius, (w-v).length, mat, axis(w-v), n, end)

    def piston(self, a, b, radius, mat=iron, n=8):
        a, b = V(a), V(b)
        for i, j, f, m in ((0, .59, 1, mat), (.07, .14, 1.14, black), (.53, .64, 1.08, steel),
                           (.64, .92, .62, chrome), (.9, 1, .94, frame)):
            self.rod(a.lerp(b, i), a.lerp(b, j), radius*f, m, n)

    def bridge(self, a, endpoint, w, h, mat, **kw):
        v, u = V(a), V(endpoint)
        self.shell((v+u)*.5, (w, h, (v-u).length), mat, r=axis(u-v), **kw)

    def hose(self, a, b, c, d, size, mat=black, n=10):
        """Cubic hydraulic line, rings transported along its tangent."""
        a, b, c, d = map(V, (a, b, c, d))
        rings = []
        for i in range(n+1):
            t, u = i/n, 1-i/n
            p = u**3*a + 3*u*u*t*b + 3*u*t*t*c + t**3*d
            direction = (u*u*(b-a) + 2*u*t*(c-b) + t*t*(d-c)).normalized()
            if i == 0:
                x = direction.orthogonal().normalized()
            y = direction.cross(x).normalized()
            x = y.cross(direction)
            rings.append([p + size * (x*cos(tau*j/7) + y*sin(tau*j/7)) for j in range(7)])
        self.stack(O, rings, mat, caps=False)

    def port(self, p, diameter, mat=frame, light=hot, r=O, n=12):
        z, scale = rot(r) @ VZ, diameter/2
        for shift, radius, length, m in ((0, 1, .3, mat), (.17, .79, .1, void),
                                          (.24, .66, .09, light), (.32, .25, .09, iron)):
            self.disc(V(p)+z*scale*shift, scale*radius, scale*length, m, r, n)

    def vents(self, p, w, h, n, r=O, mat=iron, background=void):
        m, v = rot(r), V(p)
        self.shell(v, (w, h, h/n*.3), background, .17, r=m)
        for i in range(n):
            self.shell(v+m @ V((0, h*((i+.5)/n-.5), h/n*.24)), (w*.89, h/n*.41, h/n*.57),
                       mat, 0, r=m @ Euler((-.32, 0, 0)).to_matrix())

    def seams(self, p, w, h, n, side=1, mat=black, r=O):
        m, v = rot(r), V(p)
        for i in range(n):
            self.shell(v+m @ V((w*((i+.5)/n-.5), 0, 0)), (w/n*.53, h, min(w,h)*.04),
                       mat, 0, r=m @ Euler((0, 0, -.38*side)).to_matrix())

    def studs(self, p, w, h, s, r=O, mat=frame):
        m, v = rot(r), V(p)
        for i in [-1, 1]:
            for j in [-1, 1]:
                self.disc(v+m @ V((w*.5*i, h*.5*j, 0)), s, s*.48, mat, m, 6)

    def gear(self, p, size, r=Y, mat=iron, boss=False):
        m, v = rot(r), V(p)
        def point(i):
            return v + m @ V((0, 0, size*i))
        sides = 20 if boss else 12
        self.disc(point(0), size, size*.63, black, m, sides)
        self.disc(point(.31), size*.95, size*.25, mat, m, sides, end=size*.85)
        self.disc(point(.45), size*.7, size*.09, void, m, sides)
        self.disc(point(.53), size*.49, size*.18, frame, m, sides)
        self.disc(point(.64), size*.27, size*.08, steel, m, 6)
        if boss:
            for i in range(10):
                q = point(.46)+m @ V((*rotate(i*tau/10, size*.785), 0))
                self.disc(q, size*.052, size*.058, chrome, m, 6)
            self.disc(point(.51), size*.62, size*.04, coals, m, sides, hole=size*.55)


def drone():
    body = Part('drone')
    body.shell((0, .06, -.27), (1.97, 1.10, 2.55), frame, .63, .06, taper=(.72, .84))
    body.shell((0, .22, -.19), (1.77, 1.14, 2.19), bone, .48, .05, taper=(.71, .72), shift=(0, .08))
    body.shell((0, .44, -.29), (.47, .90, 2.20), slate, .42, .03, taper=(.66, .5), shift=(0, -.06))
    body.shell((0, .16, .94), (1.31, .76, .79), black, .55, .036, taper=(.87, .83))
    body.shell((0, .44, 1.20), (1.58, .34, .76), bone, .24, .04, taper=(.75, .46), shift=(0, -.07))
    body.shell((0, .14, 1.37), (.99, .16, .09), hot, .45)
    body.port((0, .14, 1.42), .61, iron, eye)
    body.disc((0, .14, 1.53), .09, .04, fire, n=12)
    body.shell((0, -.40, .71), (.66, .47, 1.26), slate, .42, .04)
    body.disc((0, -.41, 1.37), .20, .54, frame, n=10, end=.17)
    body.disc((0, -.41, 1.67), .21, .24, iron, n=10, hole=.125, inner=void)
    body.disc((0, -.41, 1.58), .122, .03, hot, n=10)
    body.vents((0, .887, -.42), .37, .84, 6, (-pi/2,0,0))
    body.seams((0, .67, .722), .46, .25, 3, 1, rust, (-1.42,0,0))
    body.port((0, .13, -1.49), .92, iron, hot, (0, pi, 0))
    for i in (-1, 1):
        body.shell((i*.51, .536, .31), (.12,.38,1.19), frame, .24,.015,
                   r=(.113,-.09*i,0), taper=(.76,.41))
        body.rod((i*.56,.59,.63),(i*.57,.65,-.48),.04,steel)
        body.rod((i*.40,-.43,.76),(i*.44,-.33,-1.24),.055,frame)
        body.vents((i*.53,-.38,-.64),.39,.93,5,(1.58,-.12*i,0))
        body.shell((i*.88, -.39, .41), (.28, .89, 1.2), ash, .24, .03,
                   r=(.29, -.11*i, -.26*i), taper=(.5, .4))
        body.shell((i*.70, -.47, .32), (.28, .82, .85), frame, .3, r=(.19, .15*i, -.28*i))
        body.bridge((i*.38, .15, -1.18), (i*1.25, .65, -2.18), .36, .72, slate, c=.21, taper=(.42, .78))
        body.bridge((i*.39, .26, -1.31), (i*1.11, .66, -2.2), .18, .79, red, c=0, taper=(.81, .75))
        body.disc((i*.94, .12, -.12), .36, .85, black, Y)
        body.disc((i*.92, .12, -.12), .41, .17, iron, Y)
        body.shell((i*.98, .1, .31), (.4, .18, .23), sun)
        pivot = V((i*1.94, .11, -.10))
        duct = Part('duct' + str(i), body, pivot)
        rotor = Part('fan' + str(i), duct, pivot)
        duct.disc(pivot, 1.03, .45, slate, X, 20, end=.93, hole=.79, inner=iron)
        duct.disc(pivot+V((0,.20,0)), 1.05, .13, bone, X, 20, hole=.83)
        duct.disc(pivot+V((0,-.21,0)), .95, .13, ash, X, 20, hole=.82)
        duct.disc(pivot+V((0,-.27,0)), .84, .04, hot, X, 20, hole=.76)
        for j in range(3):
            a = tau*j/3
            duct.bridge(pivot+V((0, .21, 0)), pivot+V((.9*cos(a), .20, .9*sin(a))),
                        .11, .07, iron, c=0)
        for j in range(8):
            a = tau*j/8
            rotor.shell(pivot+V((.46*sin(a), 0, .46*cos(a))), (.24, .03, .61), iron,
                        0, r=Euler((0, a, 0)).to_matrix()@Euler((0, 0, .65)).to_matrix(), shift=(.23, 0))
        rotor.disc(pivot, .25, .52, frame, X, 10, end=.21)
        rotor.disc(pivot+V((0,.29,0)), .24, .17, red, X, 10)
        rotor.disc(pivot+V((0,-.28,0)), .22, .06, eye, X, 10)
        duct.shell(pivot+V((0, .08, .959)), (.93, .61, .34), bone, .29, .03, taper=(.77, .71))
        duct.shell(pivot+V((0, .08, 1.13)), (.58, .19, .08), black)
        duct.shell(pivot+V((0, .08, 1.18)), (.43, .071, .04), hot)
        duct.shell(pivot+V((i*.98, .05, 0)), (.32, .69, .87), red, .32, .045)
        duct.shell(pivot+V((i*.98, .05, -.44)), (.21, .51, .13), frame)
        duct.studs(pivot+V((0, .08, 1.142)), .52,.265,.028)
        duct.vents(pivot+V((i*.98,.048,.442)), .19,.37,3)
        for k in range(7):
            a = k*tau/7
            duct.shell(pivot+V((sin(a)*.974,.03,cos(a)*.974)),(.23,.57,.19),
                       frame, .21, .017, r=(0,a,0))
            duct.shell(pivot+V((sin(a)*1.064,.03,cos(a)*1.064)),(.14,.35,.06),
                       steel, .18, r=(0,a,0))
        duct.rod(pivot+V((i*.98,.13,-.35)), pivot+V((i*.98,.13,-1.62)), .065, iron, 6, .029)


def turret():
    shoe = Part('turret')
    for y, d, r, col, end in ((.19, .38, 2.39, frame, 2.02), (.79, .86, 2.03, ash, 1.65),
                              (1.2, .23, 1.79, frame, 1.79), (1.41, .22, 1.56, black, 1.56),
                              (1.65, .33, 1.75, iron, 1.55)):
        shoe.disc((0,y,0), r, d, col, (-pi/2, 0, 0), 16, end=end, angle=pi/16)
    for i in range(8):
        a = i*tau/8
        r = (0, a, 0)
        m = rot(r)
        shoe.shell(m @ V((0, .72, 1.89)), (.97, 1.10, 1.05), slate, .28, .05, r,
                   taper=(.83, .51), shift=(0, -.39))
        shoe.shell(m @ V((0, 1.02, 1.88)), (.80, .29, 1.16), rust if i%2 else bone,
                   .31, .03, m@rot((.62, 0, 0)))
        shoe.shell(m @ V((0, .77, 2.45)), (.73, .18, .07), black, r=r)
        shoe.shell(m @ V((0, .77, 2.49)), (.54, .07, .04), sun, r=r)
        shoe.shell(m @ V((0, 1.43, 1.56)), (.54, .091, .06), hot, r=r)
        shoe.studs(m @ V((0, .29, 2.416)),.53,.29,.074,m,mat=iron)
        shoe.vents(m @ V((.69,.74,1.91)),.49,.83,4,m)
    pivot = Part('pivot', shoe, (0, 1.57, 0))
    pivot.shell((0, 2.32, -.24), (3.89, 1.29, 2.45), frame, .52, .08)
    pivot.shell((0, 2.72, -.34), (1.55, 1.64, 2.58), bone, .29, .07, taper=(.95, .79))
    pivot.shell((0, 2.93, .91), (1.40, .96, .74), black, .35, .05)
    pivot.shell((0, 3.39, .22), (1.65, .39, 2.50), ash, .41, .04, taper=(.73,.54), shift=(0,-.025))
    pivot.port((0, 2.95, 1.39), .84, iron, eye)
    pivot.disc((0, 2.95, 1.54), .15, .06, fire, n=12)
    pivot.vents((0, 2.23, 1.044), 1.10, .51, 4)
    pivot.vents((0, 2.72, -1.641), 1.32, 1.08, 7, (0,pi,0))
    for i in (-1, 1):
        pivot.disc((i*.61, 3.75, -.79), .151, .76, iron, X, 8)
        pivot.disc((i*.61, 4.32, -.79), .045, .87, frame, X, 7)
        pivot.disc((i*.61, 4.79, -.79), .071, .111, hot, X, 7)
        pivot.shell((i*.56, 2.86, 1.31), (.086, .45, .05), hot, 0)
        pivot.shell((i*1.60, 2.31, -1.09), (1.51, 1.18, 1.03), rust, .27, .06)
        pivot.vents((i*1.55, 2.38, -1.617), 1.14, .73, 4, (0,pi,0))
        pivot.gear((i*2.16, 2.63, .03), .66, (0, i*pi/2, 0))
        pivot.piston((i*1.71, 2.31, -.64), (i*1.72, 1.74, 1.59), .12)
        pivot.hose((i*1.92,2.71,-1.24), (i*2.49,2.07,-1.26), (i*2.31,1.66,.99),
                   (i*1.13,1.93,.93),.077)
        pivot.vents((i*.76,2.75,-.39), .93, .74, 4, (0,i*pi/2,0))
        gun = Part('barrel'+str(i), pivot, (i*1.58, 2.63, .03))
        gun.shell((i*1.59, 2.77, .17), (1.43, 1.43, 2.23), bone, .52, .06, taper=(.89, .93))
        gun.shell((i*1.59, 3.23, .17), (.45, .77, 2.25), red, .19, .04, taper=(1, .61))
        gun.disc((i*1.59, 2.69, 1.29), .58, .24, black)
        gun.disc((i*1.59, 2.69, 1.61), .48, .58, iron, n=12, end=.39)
        gun.disc((i*1.59, 2.69, 2.14), .29, 1.23, frame, n=12)
        for z in (1.98, 2.18, 2.38):
            gun.disc((i*1.59, 2.69, z), .36, .08, steel)
        gun.disc((i*1.59, 2.69, 2.96), .47, .74, slate, n=12, end=.39, hole=.25)
        gun.disc((i*1.59, 2.69, 3.30), .435, .19, iron, n=12, hole=.27, inner=void)
        gun.disc((i*1.59, 2.69, 3.02), .25, .071, hot, n=12)
        gun.studs((i*1.59, 2.77, 1.294), .92, .95, .061)
        gun.vents((i*1.96,3.468,-.33), .39,.82,5,(-pi/2,0,0))
        gun.vents((i*1.22,3.468,-.33), .39,.82,5,(-pi/2,0,0))
        gun.studs((i*1.59,3.618,.02),.31,.86,.041,(-pi/2,0,0))
        for side in (-1,1):
            gun.rod((i*1.59+side*.27, 2.93, 1.66), (i*1.59+side*.27,2.93,2.60),.057,iron)
        for j in range(6):
            dx,dy = rotate(j*tau/6,.43)
            gun.shell((i*1.59+dx,2.69+dy,2.91),(.095,.19,.45),black,.21,r=(0,0,j*tau/6))


def walker():
    hip = Part('walker')
    hip.shell((0, 3.05, -.21), (2.13, 1.05, 1.71), frame, .29, .07)
    hip.disc((0, 3.51, -.18), .94, .56, black, X)
    hip.disc((0, 3.52, -.18), .91, .056, hot, X)
    hip.shell((0, 2.98, .59), (1.42, .82, .44), ash, .39, .06, taper=(.69, .8))
    hip.vents((0, 2.96, .825), .68, .44, 3)
    body = Part('body', hip, (0, 3.54, -.18))
    body.shell((0, 4.72, -.18), (3.35, 2.44, 2.83), frame, .51, .14, taper=(.78, .77))
    body.shell((0, 4.92, .81), (2.82, 1.77, 1.72), slate, .37, .08, taper=(.77, .67))
    body.shell((0, 5.59, .25), (3.11, 1.04, 3.15), bone, .44, .08,
               taper=(.63, .51), shift=(0, -.27))
    body.shell((0, 5.88, .34), (.67, .61, 3.10), red, .18, .06,
               taper=(.53, .38), shift=(0, -.43))
    body.shell((0, 4.78, 1.67), (1.92, .48, .24), black, .59)
    body.shell((0, 4.81, 1.82), (1.65, .164, .08), hot, .81)
    body.port((0, 4.81, 1.86), .85, black, eye)
    body.disc((0, 4.81, 2.015), .17, .06, fire)
    body.shell((0, 4.05, 1.17), (2.02, .94, 1.21), ash, .51, .06, taper=(.68, .62), shift=(0, .04))
    body.vents((0, 4.05, 1.80), .97, .48, 4)
    body.shell((0, 4.97, -1.56), (2.14, 2.72, .98), slate, .21, .04)
    body.vents((0, 5.12, -2.07), 1.48, 1.67, 8, (0, pi, 0))
    for i in (-1, 1):
        x = 1.12*i
        thigh = Part('thigh'+str(i), hip, (x, 3.04, -.22))
        knee = Part('shin'+str(i), thigh, (x, 1.66, -1.23))
        foot = Part('foot'+str(i), knee, (x, .49, .23))
        thigh.gear((x*1.20, 3.04, -.22), .66, (0, i*pi/2, 0))
        thigh.bridge((x, 2.88, -.49), (x, 1.71, -1.27), .93, 1.01, slate, c=.32, b=.08)
        thigh.shell((x, 2.46, .13), (.94, 1.41, .77), ash, .24, .065, r=(.52, 0, 0))
        thigh.piston((x, 3.16, -1.26), (x, 1.7, -1.66), .19)
        knee.gear((x*1.21, 1.66, -1.23), .56, (0, i*pi/2, 0))
        knee.bridge((x, 1.66, -1.23), (x, .49, .23), .91, .69, frame, c=.38, b=.04)
        knee.shell((x, 1.32, -.25), (1.06, 1.28, 1.27), bone, .30, .05,
                   r=(.58, 0, 0), taper=(.82, .68))
        knee.piston((x+i*.45, 1.37, -1.38), (x+i*.45, .35, .26), .136)
        knee.shell((x, 1.08, .55), (.83, .42, .20), rust, r=(.58, 0, 0))
        foot.shell((x, .31, .20), (1.45, .55, 1.61), slate, .48, .05)
        foot.disc((x, .56, .23), .34, 1.27, iron, Y)
        for j in (-1,1):
            foot.shell((x+j*.41, .25, 1), (.58, .51, .93), ash, .18, .06,
                       taper=(.73, .48), shift=(j*.14, -.09))
        body.shell((i*1.27, 4.75, .79), (.62, 1.68, 1.58), bone, .41, .05, r=(0, -.29*i, -.23*i),
                   taper=(.73, .77))
        body.shell((i*1.06, 4.73, 1.61), (.14, .72, .12), red, r=(0,-.29*i,-.23*i))
        body.shell((i*1.31, 5.77, -.18), (.88, .81, 2.52), ash, .39, .065, taper=(.64,.72))
        body.vents((i*1.34, 6.17, -.46), .61, 1.18, 5, (-pi/2,0,0))
        body.rod((i*1.11, 5.86, -1.53),(i*1.18, 7.41, -1.74), .066, iron, 7)
        body.rod((i*1.11, 5.84, -1.53),(i*1.14, 6.49, -1.65), .18, frame, 8,.13)
        body.disc((i*1.18, 7.41, -1.74), .079, .09, hot, X, 7)
        body.disc((i*1.92, 4.93, -.26), .52, 1.32, iron, Y)
        body.shell((i*2.27, 5.07, -.30), (1.54, 1.71, 2.49), frame, .44, .08)
        body.shell((i*2.34, 5.59, -.21), (1.70, 1.24, 2.72), bone, .42, .11, taper=(.81, .74))
        body.seams((i*2.33, 5.55, 1.159), .83, .43, 4, i, red)
        body.shell((i*2.36,5.04,1.06), (1.05,.28,.31),black,.34,.027)
        body.shell((i*2.36,5.04,1.239), (.63,.087,.06), coals)
        body.studs((i*2.33,5.59,1.154),1.08,.54,.042)
        body.vents((i*2.57,6.227,-.63),.73,1.11,7,(-pi/2,0,0))
        body.hose((i*2.98, 4.88,-.35), (i*3.59, 4.63,-.31), (i*2.81,4.26,.74),
                  (i*2.61, 4.19,.38), .091)
        body.shell((i*.77,5.37,1.83),(.27,.20,.071),black,.18)
        body.studs((i*.74,5.37,1.87), .98,.19,.042)
        body.shell((i*.76,4.61,1.768),(.56,.19,.35),iron,.15,.019,r=(.17,-.16*i,.24*i))
        body.shell((i*.76,5.11,1.77),(.89,.24,.32),frame,.13,.022,r=(.21,-.14*i,.27*i))
        body.rod((i*.64,3.63,.89),(i*.94,3.94,1.37),.111,frame)
        thigh.vents((x,2.47,.594),.66,.72,5,(.52,0,0))
        thigh.studs((x,2.48,.616),.69,.87,.054,(.52,0,0))
        knee.seams((x,.975,.661),.54,.23,3,i,ash,(.58,0,0))
        foot.studs((x,.58,.36),.99,.84,.067,(-pi/2,0,0),iron)
        foot.gear((x+i*.61,.54,.22),.33,(0,i*pi/2,0))
        foot.vents((x,.61,.62),.71,.49,3,(-pi/2,0,0))
        body.gear((i*2.95, 4.94, -.36), .62, (0, i*pi/2, 0))
        body.bridge((i*2.16, 4.93, -.26), (i*2.31, 3.74, -.49), .78, .78, iron)
        body.hose((i*1.14, 4.05, -1.69), (i*1.71, 2.04, -1.82),
                  (i*2.11, 2.31, -1.30), (i*2.27, 3.85, -.48), .168)
        arm = Part('arm'+str(i), body, (i*2.32, 3.91, -.36))
        arm.shell((i*2.32, 3.78, .18), (1.35, 1.34, 2.54), slate, .55, .06)
        arm.shell((i*2.32, 3.78, .53), (1.42, 1.41, 1.03), rust, .59, .04)
        arm.disc((i*2.32, 3.78, 1.44), .64, .29, iron)
        arm.gear((i*2.92, 3.86, -.36), .51, (0, i*pi/2, 0))
        arm.vents((i*3.04,3.78,.54),.71,.72,4,(0,i*pi/2,0))
        arm.studs((i*2.32,3.78,1.599),.69,.73,.051)
        for j in (-1,1):
            arm.piston((i*2.32+j*.43,3.34,.81), (i*2.32+j*.41,3.35,2.32),.092)
        if i == 1:
            barrels = Part('spinner', arm, (i*2.32, 3.78, 1.38))
            for j in range(5):
                xy = rotate(j*tau/5, .32)
                barrels.disc((i*2.32+xy[0], 3.78+xy[1], 2.39), .159, 2.01, iron, n=8)
                barrels.disc((i*2.32+xy[0], 3.78+xy[1], 3.41), .13, .09, void, n=8)
            for z in (1.75, 2.10, 2.94, 3.13):
                barrels.disc((i*2.32, 3.78, z), .57, .13, frame)
            barrels.disc((i*2.32, 3.78, 3.29), .16, .24, hot)
        else:
            arm.disc((i*2.32, 3.78, 2.09), .52, 1.02, frame)
            arm.disc((i*2.32, 3.78, 2.68), .62, .46, ash, n=12, hole=.40, inner=void)
            arm.disc((i*2.32, 3.78, 2.62), .395, .067, hot)
            for j in range(3):
                arm.disc((i*2.32, 3.78, 1.73+.25*j), .60, .11, steel)



def boss_legs(hull):
    """Four independently posed two-link limbs and rockable toe clusters."""
    for i in (-1, 1):
        for j in (-1, 1):
            suffix = ('E' if i==1 else 'W') + ('F' if j==1 else 'A')
            a = V((i*3.61, 6.21, j*2.46))
            b = V((i*7.90, 8.11, j*5.89))
            c = V((i*9.42, 1.24, j*7.73))
            s = V((i*.62, 0, -j*.78))
            v = V((0,1,0))
            t = V((i*.78, 0, j*.62))
            u = (v - (a-b).normalized()*v.dot((a-b).normalized())).normalized()
            thigh = Part('hip'+suffix, hull, a)
            shin = Part('knee'+suffix, thigh, b)
            foot = Part('toe'+suffix, shin, c)
            thigh.bridge(a-t*.36, b, 2.14, 2.33, slate, c=.44, b=.09)
            thigh.gear(a+t*.83, 1.69, axis(t), frame)
            thigh.bridge(a+v*1.34-t*.61, b+v*1.34, 2.97, .96, ash, c=.31, b=.14, taper=(.91,.81))
            thigh.bridge(a+v*1.54-t*.62, b+v*1.52+t*.21, 1.56, .75, bone, c=.26, b=.15,
                         taper=(.67, .81))
            for k in (-1,1):
                span = s*k
                thigh.piston(a+span*1.19+u*.14, b+span*1.30+u*.43, .31)
                thigh.piston(a+span*.89-u*.98, b+span*.81-u*.82, .21, rust)
                thigh.hose(a+span*.68-u*1.12, a+span*1.17-u*2.40, b+span*1.10-u*1.68,
                           b+span*1.13-u*.83, .16)
                thigh.bridge(a.lerp(b,.45)+span*1.11+v*.68, a.lerp(b,.67)+span*1.14+v*.66,
                             .67, 1.33, iron, c=.25, b=.05)
                shin.gear(b+span*1.22, 1.33, axis(span), iron, True)
            shin.rod(b-s*1.37,b+s*1.37,1.24,frame,16)
            shin.bridge(b-v*.56,c, 2.43, 2.13, frame, c=.47, b=.13, taper=(.71,.77))
            # layered forward-facing greaves angled outward over the shin
            rm = axis(t)
            k = c.lerp(b, .66)
            shin.shell(k+t*.72, (2.86, 4.91, 1.86), slate, .52, .12,
                       rm@rot((-.19,0,0)), taper=(.93, .91))
            shin.shell(k+t*1.33+v*.62, (2.75, 4.72, 1.43), bone, .39, .15,
                       rm@rot((-.24,0,0)), taper=(.76,.76), shift=(0,-.31))
            shin.shell(k+t*1.67+v*1.44, (2.91, 1.26, 1.08), rust, .39, .08,
                       rm@rot((-.24,0,0)), taper=(.77,.83))
            shin.shell(k+t*2.09+v*1.53, (1.67, .30, .27), black, .31, .026, rm)
            shin.shell(k+t*2.24+v*1.53, (1.39, .117, .083), hot, .25, r=rm)
            shin.vents(k+t*2.21-v*.22, 1.36, .98, 5, rm@rot((-.24,0,0)))
            shin.studs(k+t*2.16+v*.16,1.63,1.92,.079,rm@rot((-.24,0,0)))
            shin.seams(k+t*2.41-v*1.07, 1.37,.51,4,i,rust,rm@rot((-.24,0,0)))
            shin.bridge(k+t*1.39+v*2.81, k+t*1.92+v*1.95, 1.36, .65, frame, c=.26, b=.095)
            shin.vents(k+t*1.91+v*2.36, .91, .7, 3, rm@rot((-.37,0,0)))
            for h in (-1,1):
                span = s*h
                shin.piston(b+span*.94-t*.91, c+span*.83-t*.82, .37, slate)
                shin.piston(b-v*.83+span*1.03+t*.33, c+span*.73+t*.63, .30, rust)
                shin.hose(b+span*1.14-t*.71, b+span*1.54-t*2.46,
                          c+span*1.41-t*1.82+v*3.82, c+span*.9-t*.32+v*1.21, .147, black)
                shin.gear(c+span*.87, .97, axis(span), frame)
                shin.hose(k+span*1.21+t*.89+v*1.81, k+span*2.23+t*.72+v*.79,
                          k+span*1.87+t*1.16-v*.15,k+span*.61+t*.73-v*1.56, .119,frame)
                shin.shell(k+t*1.83+v*1.76+span*.96,(.49,1.34,.48),frame,.24,.047,rm@rot((-.24,0,0)))
            shin.bridge(c+v*.27+t*1.04,c+v*2.29+t*.53, 1.34, .79, ash, c=.38, b=.12)
            foot.disc(c-v*.49, 1.68, 1.35, frame, X, 12, end=2.03)
            foot.disc(c-v*.60, 1.93, .16, steel, X)
            foot.disc(c-v*.95, 2.06, .18, black, X)
            for h in (-1,0,1):
                direction = (t+s*h*.85).normalized()
                foot.shell(c+direction*1.73-v*.59,(1.39,1.38,2.52), ash if h else iron,
                           .34, .12, axis(direction), taper=(.49, .38), shift=(0,-.37))
                foot.shell(c+direction*2.67-v*.89,(.96,.65,1.17), frame,
                           .42, .06, axis(direction), taper=(.58,.64), shift=(0,-.10))
                foot.bridge(c+direction*1.59-v*.067,c+direction*2.27-v*.36,.82,.33, rust)
            foot.bridge(c-t*.86-v*.42,c-t*2.42-v*.96, 1.42,.89, slate, c=.20, b=.10,
                        taper=(.67,.59))
            # External double acting ram. These two links aim at one another
            # after the IK pass. The rod slides inside the annular sleeve.
            start = a.lerp(b,.14) - s*1.47 - v*.88
            stop = b.lerp(c,.68) - s*1.44 - t*.37
            sleeve = Part('sleeve'+suffix, thigh, start)
            plunger = Part('plunger'+suffix, shin, stop)
            for at, parent in ((start,thigh),(stop,shin)):
                parent.rod(at+s*.81,at-s*.29,.45,frame,12)
                parent.gear(at-s*.29,.39,axis(-s),iron)
            m = axis(stop-start)
            for lo,hi,r,col in ((.03,.56,.35,rust),(.09,.18,.44,iron),(.31,.37,.39,steel),
                                (.46,.59,.42,frame),(.53,.57,.445,steel),(.58,.615,.367,black)):
                sleeve.disc(start.lerp(stop,(lo+hi)/2),r,(stop-start).length*(hi-lo),col,m,12,hole=.238)
            plunger.rod(stop,start.lerp(stop,.31),.226,chrome,12)
            plunger.rod(stop,start.lerp(stop,.88),.297,frame,12)
            plunger.rod(start.lerp(stop,.88),start.lerp(stop,.84),.317,steel,12)


def eye_assembly(body):
    centre = V((0, 10.28, 0))
    # Concentric, deeply recessed furnace shutter
    for r, z, dep, col, hole in ((3.18,4.12,1.50,frame,None), (3.09,4.91,.44,ash,2.73),
                                 (2.94,5.17,.28,slate,2.47), (2.69,5.36,.22,steel,2.52),
                                 (2.59,5.47,.11,coals,2.51), (2.43,4.96,.61,black,None),
                                 (2.34,5.26,.18,coals,1.37), (1.61,5.32,.49,frame,None),
                                 (1.45,5.57,.36,steel,1.21), (1.36,5.79,.25,black,1.16),
                                 (1.16,5.62,.43,hot,None), (.96,5.83,.14,eye,None),
                                 (.70,5.91,.15,fire,None), (.36,6.02,.13,eye,None)):
        body.disc(centre+V((0,0,z)), r, dep, col, n=40, hole=hole)
    rotor = Part('shutter', body, centre)
    for i in range(24):
        a = i*tau/24
        def xy(r,z):
            return centre+V((*rotate(a,r),z))
        body.disc(xy(2.798,5.33), .092, .104, iron, n=6)
        rotor.shell(xy(1.98,5.51), (.91, .29, .32), slate, .12,
                    r=(0,0,a+.48), shift=(.08,-.17))
        rotor.shell(xy(2.26,5.72), (.31,.21,.15), red if i%3 else hot, .19,
                    r=(0,0,a+.48))
        body.shell(xy(1.41,5.84), (.31,.13,.19), frame, .22, r=(0,0,a))
        body.disc(xy(1.46,5.95), .048,.061,chrome,n=6)
        if i%2 == 0:
            body.shell(xy(1.08,5.86), (.09,.14,.08), black, .15, r=(0,0,a))
    # Pairs of squinting shrouds, open further after phase change
    for i in [-1,1]:
        jaw = Part('jaw'+str(i), body, (0,10.28+i*2.58,4.79))
        jaw.shell((0,10.28+i*2.25,4.91), (5.66,1.83,2.67), slate, .52, .16,
                  r=(i*.24,0,0), taper=(.74,.58))
        jaw.shell((0,10.28+i*2.52,4.88), (5.67,1.57,2.96), bone, .57, .12,
                  r=(i*.24,0,0), taper=(.79,.64))
        jaw.shell((0,10.28+i*2.64,4.91), (1.14,1.68,3.14), red, .29, .12,
                  r=(i*.24,0,0), taper=(.81,.65))
        for j in (-1,1):
            jaw.studs((j*1.43,10.28+i*2.17,6.39),.84,.47,.076,(i*.24,0,0))
            jaw.shell((j*1.43,10.28+i*2.15,6.41),(.58,.35,.12),slate,.28,.02,(i*.24,0,0))
            jaw.seams((j*1.43,10.28+i*2.15,6.48),.43,.21,4,j,ash,(i*.24,0,0))
            jaw.shell((j*1.21,10.28+i*1.73,6.34), (1.45,.11,.19), hot, .32, r=(i*.28,0,0))
            body.hose((j*3.12,10.28+i*.11,4.52),(j*3.17,10.28+i*2.42,5.21),
                      (j*3.04,10.28+i*2.67,5.34), (j*2.33,10.28+i*2.76,4.81), .18, black)


def siege_weapons(body,i):
    # Independently stabilized siege cannon, keyed cheek plate, recoil sled
    x = i*6.26
    shoulder = Part('cannon'+str(i), body, (x, 11.48, -.68))
    shoulder.shell((x,11.46,-.92), (3.21, 3.61, 5.13), frame, .43, .12)
    shoulder.shell((x,12.48,-.44), (3.47, 1.81, 5.24), ash, .38,.13, taper=(.84,.71))
    shoulder.shell((x,12.89,-.35), (2.48, 1.27, 5.57), bone, .31,.12, taper=(.85,.77))
    shoulder.shell((x,11.64,1.29), (3.74,3.32,2.11), slate, .55,.12)
    shoulder.gear((x+i*1.62, 11.48,-.68),1.31,(0,i*pi/2,0),ash, True)
    shoulder.vents((x+i*1.71, 11.55,-2.68),1.19,1.77,8,(0,i*pi/2,0))
    shoulder.shell((x,10.10,-1.29), (2.74,1.64,3.68), rust,.42,.17)
    shoulder.vents((x,10.17,.61),1.74,.88,5)
    shoulder.studs((x,11.64,2.36), 2.65,2.31,.134,mat=steel)
    gun = Part('ram'+str(i), shoulder, (x, 11.48, -.68))
    for z, r, length, mat, end, hole in (
        (2.38,1.42,.51, frame, 1.32, None), (2.93,1.28,.81, iron, 1.14, None),
        (3.37,1.25,.27, chrome, None, None), (4.96,.96,3.14, frame,None,None),
        (6.28,1.04,1.47, black,None,None), (6.66,1.11,.22, ash,None,None),
        (7.03,1.18,.78, iron,1.12,None), (7.71,1.30,.91, slate,1.23,.83),
        (8.04,1.36,.43,bone,1.19,.84), (7.73,.91,.31,hot,None,None),
        (7.94,.68,.22,void,None,None), (8.12,.38,.18,coals,None,None)):
        gun.disc((x,11.58,z),r,length,mat,n=16,end=end,hole=hole,angle=pi/16)
    for j in range(6):
        gun.disc((x, 11.58, 3.73+j*.41),1.08,.136, steel if j==0 else iron,n=16)
        a = j*tau/6
        gun.shell((x+1.11*cos(a),11.58+1.11*sin(a),5.07),(.34,.47,3.26),
                  rust if j in (0,3) else frame, .25, .04, r=(0,0,a))
        gun.shell((x+1.28*cos(a),11.58+1.28*sin(a),4.85),(.067,.17,2.21),hot,0,r=(0,0,a))
        gun.shell((x+1.23*cos(a),11.58+1.23*sin(a),7.36),(.27,.55,1.01),
                  rust if j%3==2 else iron, .26,.04, r=(0,0,a))
        gun.seams((x+1.39*cos(a),11.58+1.39*sin(a),7.33),.65,.36,3,
                  i,black,rot((0,0,a))@rot(Y))
        for k in (0,1):
            u,v = rotate(a+k*pi/6,1.01)
            gun.disc((x+u,11.58+v,8.27),.086,.075,frame,n=6)
            gun.disc((x+u,11.58+v,8.31),.053,.038,steel,n=6)
    gun.disc((x,11.58,8.21),.89,.13,frame,n=24,hole=.747)
    gun.disc((x,11.58,8.11),.81,.047,steel,n=24,hole=.734)
    for j in (-1,1):
        shoulder.piston((x+j*1.54,11.13,1.47), (x+j*1.06,11.13,5.76), .24)
    # Broad, rising shoulder artillery. Doors slide up when the boss enrages.
    x = i*5.02
    pod = Part('pod'+str(i), body, (x,13.34,-2.67))
    pod.shell((x,14.67,-2.96), (4.18,3.60,4.64),slate,.31,.11)
    pod.shell((x,14.90,-2.69), (4.31,3.32,3.44),ash,.34,.12)
    pod.shell((x,15.68,-2.68), (4.17,1.97,3.03), bone,.27,.11)
    pod.shell((x,14.73,-.68), (4.27,3.56,.81), frame,.37,.08)
    pod.shell((x,14.73,-.33), (3.81,3.17,.55),black,.21,.08)
    for a in range(-1,2):
        for b in range(-1,2):
            p = (x+a*1.16,14.74+b*.99,0)
            pod.disc(p,.47,.35,iron,n=10,hole=.34)
            pod.disc((p[0],p[1],.08),.30,.43,rust,n=10,end=.087)
            pod.disc((p[0],p[1],.26),.10,.13,hot,n=8)
    pod.vents((x+i*2.16,14.81,-2.83),2.47,1.81,8,(0,i*pi/2,0))
    cap = Part('cap'+str(i),pod,(x,16.45,-.16))
    cap.shell((x,14.77,.44),(3.93,3.27,.38),bone,.25,.08)
    cap.shell((x+i*1.17,14.77,.60),(.54,3.24,.17),rust,.17)
    cap.shell((x-i*.45,14.56,.63),(2.14,1.39,.14),frame,.14)
    cap.vents((x-i*.45,14.56,.77),1.88,1.16,5,mat=iron,background=coals)
    cap.seams((x-i*.45,15.83,.65),1.96,.42,6,i,rust)
    cap.studs((x,14.77,.65),3.42,2.56,.073)
    for j in (-1,1):
        cap.disc((x+j*1.17,16.34,.41),.23,.90,iron,Y,10)
        cap.disc((x+j*1.17,16.34,.41),.28,.28,frame,Y,10)
        cap.disc((x+j*1.17,13.17,.41),.18,.41,frame,Y,10)
    pod.shell((x+i*2.04,15.89,-.66),(1.07,.87,1.84),frame,.39,.09)
    pod.port((x+i*2.04,15.88,.27),.61,iron,sun)
    pod.rod((x+i*2.32,16.31,-.71),(x+i*2.45,17.39,-.74),.079,iron)
    pod.disc((x+i*2.45,17.39,-.74),.15,.29,hot,X,8)
    pod.shell((x,14.77,-5.24),(3.81,3.34,.57),iron,.29,.08)
    pod.vents((x,14.79,-5.58),2.72,2.13,8,(0,pi,0))


def service_deck(body):
    """Crew-scale grating, railings, signal antenna, breakaway covers."""
    body.shell((0,14.62,3.79),(6.17,.51,2.28),frame,.19,.05)
    body.shell((0,14.77,4.78),(6.23,.53,.46),iron,.29,.04)
    body.seams((0,14.76,5.024),5.79,.31,22,1,yellow)
    body.shell((0,15.03,3.16),(3.71,1.89,1.69),slate,.39,.16,taper=(.82,.91))
    body.shell((0,15.52,3.66),(3.67,1.13,1.07),iron,.32,.08,taper=(.92,.74))
    body.shell((0,15.66,4.23),(3.31,.55,.27),black,.43,.06)
    body.shell((0,15.68,4.39),(2.82,.112,.09),coals,.21)
    for i in (-1,1):
        body.vents((i*1.06,15.12,4.137),.71,.34,3)
        body.shell((i*2.66,14.15,3.83),(.47,1.44,1.14),frame,.29,.05,r=(.46,0,0))
        for k in range(4):
            x = i*(1.48+k*.51)
            body.rod((x,14.94,4.79),(x,15.89,4.79),.043,iron,6)
        for y in (15.33,15.89):
            body.rod((i*1.44,y,4.79),(i*3.06,y,4.79),.049,yellow if y>15.7 else frame,6)
            body.rod((i*3.01,y,4.79),(i*3.01,y,3.34),.049,yellow if y>15.7 else frame,6)
        body.rod((i*3.01,14.62,3.36),(i*3.01,15.89,3.36),.049,iron,6)
        body.disc((i*.73,16.02,3.32),.49,.31,frame,X,12)
        body.disc((i*.73,16.22,3.32),.39,.14,iron,X,12)
        for j in range(3):
            x = i*(.56+j*.22)
            body.rod((x,16.12,3.32),(x,16.61+.36*j+.22*i,3.32),.039,steel,7)
    for y in (13.01,13.63,14.25):
        body.shell((0,y,4.43),(4.21,.57,.66),frame,.24,.061)
        body.vents((0,y,4.78),3.66,.43,2,mat=iron,background=black)


def boss():
    hull = Part('boss')
    hull.shell((0,6.18,0), (8.52,3.39,8.41),frame,.47,.17)
    hull.shell((0,6.48,.05), (8.22,3.21,9.37), slate,.41,.14)
    hull.shell((0,5.82,.12), (5.92,2.73,9.87), iron,.38,.14)
    hull.disc((0,7.84,0),5.42,1.68,black,X,24)
    hull.disc((0,7.61,0),5.51,.27,steel,X,24)
    hull.disc((0,7.94,0),5.53,.14,coals,X,24)
    hull.disc((0,4.46,0),3.21,1.27,slate,X,24,end=2.67)
    hull.disc((0,3.77,0),2.76,.31,iron,X,24)
    hull.disc((0,3.58,0),2.24,.16,coals,X,24)
    hull.disc((0,3.45,0),1.94,.15,black,X,24)
    for j in range(20):
        a = tau*j/20
        hull.shell((5.43*sin(a),7.83,5.43*cos(a)),(.52,.96,.47),frame,.24,.04,r=(0,a,0))
    for i in (-1,1):
        hull.shell((i*2.64,6.14,4.38),(2.12,2.76,1.67),ash,.43,.13,r=(.11,i*.13,0))
        hull.shell((i*2.71,6.38,5.18),(1.78,1.08,.41),bone,.25,.04,r=(.11,i*.13,0))
        hull.vents((i*2.74,6.36,5.43),1.28,.64,4,(.11,i*.13,0))
        hull.hose((i*3.61,6.58,3.59),(i*3.91,4.71,5.91),
                  (i*2.61,2.71,4.61),(i*1.41,4.89,2.86),.25)
        hull.hose((i*3.42,6.41,3.62),(i*3.71,5.03,5.81),
                  (i*2.44,3.17,4.66),(i*1.32,4.98,2.78),.21,rust)
    hull.vents((0,5.82,5.12),3.21,1.52,6,mat=frame,background=coals)
    boss_legs(hull)
    body = Part('body',hull,(0,8.11,0))
    body.shell((0,10.69,-.87), (11.27,5.98,9.97),slate,.39,.22,taper=(.87,.76))
    body.shell((0,12.26,-1.10), (10.43,4.53,10.07),iron,.31,.19,taper=(.86,.68))
    body.shell((0,13.45,-.81), (8.94,2.78,9.99),ash,.24,.19,taper=(.84,.46))
    body.shell((0,14.23,-.11),(5.67,1.97,8.67),bone,.52,.16,taper=(.79,.48),shift=(0,-.45))
    body.vents((0,10.78,-5.91),7.92,3.57,11,(0,pi,0),mat=frame,background=coals)
    body.vents((0,15.23,-.83),3.89,5.14,11,(-pi/2,0,0))
    service_deck(body)
    eye_assembly(body)
    for i in (-1,1):
        body.shell((i*3.74,10.61,3.52),(2.94,5.86,3.66),frame,.37,.13,r=(0,i*.29,-i*.07),
                   taper=(.72,.76))
        body.shell((i*3.72,11.76,3.73),(2.51,4.74,3.71),bone,.31,.16,r=(0,i*.29,-i*.15),
                   taper=(.61,.74))
        body.shell((i*3.82,11.74,3.81),(.74,4.79,3.95),red,.21,.05,r=(0,i*.29,-i*.15),
                   taper=(.54,.76))
        body.shell((i*4.15,10.49,5.42),(1.41,2.18,.64),slate,.36,.07,r=(0,i*.29,-i*.15))
        body.vents((i*4.25,10.43,5.76),1.03,1.56,7,(0,i*.29,-i*.15),mat=iron,background=hot)
        body.studs((i*4.39,11.98,5.56),.84,1.91,.11,(0,i*.29,-i*.15))
        body.shell((i*4.24,8.64,3.74),(2.34,1.78,2.84),ash,.36,.14,r=(0,i*.24,0))
        body.seams((i*4.54,8.63,5.16),1.34,.47,6,i,rust,(0,i*.24,0))
        for j in (-1,1):
            x, z = i*(2.41+j*.67), -4.66
            body.disc((x,14.39,z),.64,4.16,frame,X,14)
            body.disc((x,15.71,z),.71,.32,steel,X,14)
            body.disc((x,16.24,z),.67,.49,iron,X,14,hole=.54)
            body.disc((x,16.51,z),.66,.12,coals,X,14,hole=.54)
            body.disc((x,16.65,z),.68,.25,slate,X,14,hole=.54)
            body.disc((x,16.71,z),.51,.09,void,X)
        body.rod((i*2.06,13.92,-2.51),(i*2.61,18.41,-2.51),.15,frame,8,.081)
        body.rod((i*2.06,13.92,-2.51),(i*2.25,15.61,-2.51),.34,iron,10,.23)
        body.disc((i*2.61,18.41,-2.51), .15,.21,hot,X,8)
        body.shell((i*5.58,11.07,-3.46),(2.74,4.11,4.26),rust,.31,.10)
        body.vents((i*5.48,11.16,-5.61),1.78,2.79,11,(0,pi,0))
        body.hose((i*5.21,9.26,-4.74),(i*7.63,5.58,-3.57),(i*7.61,8.76,-2.13),
                  (i*6.41,10.36,-1.49),.39,black)
        body.hose((i*5.12,9.34,-4.97),(i*7.31,6.16,-3.45),(i*7.32,8.77,-2.64),
                  (i*6.11,10.36,-1.52),.28,iron)
        siege_weapons(body,i)



def occluder(prefix):
    coords, faces = [], []
    for p in parts.values():
        if p.prefix != prefix:
            continue
        base = len(coords)
        coords.extend(bvec(v) for v in p.verts)
        faces.extend([i+base for i in face] for face in p.faces)
    return BVHTree.FromPolygons(coords, faces)


def assemble(p, tree):
    mesh = bpy.data.meshes.new(p.name)
    mesh.from_pydata([bvec(v-p.pivot) for v in p.verts], [], p.faces)
    mesh.update()
    o = bpy.data.objects.new(p.name, mesh)
    p.node = o
    p.collection.objects.link(o)
    o.location = bvec(p.pivot)
    if p.parent:
        o.parent = p.parent.node
        o.location -= V(bvec(p.parent.pivot))
    for mat in palette:
        mesh.materials.append(mat.bsdf)
    # Twelve rays per vertex against the complete rest-pose assembly.
    R = {'boss': 2.4, 'drone': .42, 'walker': .84, 'turret': .72}[p.prefix]
    H = 12
    directions = []
    for j in range(H):
        phi, h = j*2.39996323, sqrt((j+.5)/H)
        g = sqrt(1-h*h)
        directions.append(V((g*cos(phi), g*sin(phi), h)))
    ambient = []
    offset = V(bvec(p.pivot))
    for vertex in mesh.vertices:
        normal = vertex.normal
        v = offset + vertex.co + normal*.007
        q = VZ.rotation_difference(normal)
        blockage = 0
        for sample in directions:
            distance = tree.ray_cast(v, q @ sample, R)[3]
            if distance is not None:
                blockage += 1-distance/R
        ambient.append((1 - blockage/H*.84)**1.4)
    mesh.uv_layers.new(name='Surface')
    mesh.uv_layers.new(name='Brush')
    colors = mesh.color_attributes.new(name='Albedo', type='BYTE_COLOR', domain='CORNER')
    surface = mesh.uv_layers['Surface'].data
    brush = mesh.uv_layers['Brush'].data
    for face, (coat, shade) in zip(mesh.polygons,p.coats):
        face.material_index = coat.slot
        x,y,z = map(abs,face.normal)
        a,b = (1,2) if x>max(y,z) else (0,1) if z>y else (0,2)
        for idx in face.loop_indices:
            vi = mesh.loops[idx].vertex_index
            v = mesh.vertices[vi].co + offset
            strength = 1 if coat.emit else shade*ambient[vi]
            colors.data[idx].color = (*[min(1,h*strength) for h in coat.rgb], 1)
            surface[idx].uv = (1+coat.emit if coat.emit else coat.metal, 1-coat.rough)
            brush[idx].uv = (v[a]*.45, 1-v[b]*.45)
    mesh.update()
    mesh.calc_loop_triangles()
    return len(mesh.loop_triangles)


def create_stage():
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new('Cyclorama')
    scene.world.color = (.21,.27,.36)
    stage = bpy.data.collections.new('Inspection rig')
    scene.collection.children.link(stage)
    cam = bpy.data.objects.new('Preview', bpy.data.cameras.new('Preview'))
    scene.camera = cam
    stage.objects.link(cam)
    cam.data.lens = 58
    def aim(o,p):
        o.rotation_euler = (V(bvec(p))-o.location).to_track_quat('-Z','Y').to_euler()
    cam.location = bvec((28,18,42))
    aim(cam,(0,7,0))
    for name, at, color, power, width in (
        ('Upper',(-13,28,9),(1,.87,.75),18000,14),
        ('Kicker',(10,26,-14),(.48,.68,1),29000,12),
        ('Bounce',(18,5,16),(1,.51,.27),5600,13)):
        light = bpy.data.lights.new(name,'AREA')
        light.color, light.energy, light.size = color,power,width
        o = bpy.data.objects.new(name,light)
        stage.objects.link(o)
        o.location = bvec(at)
        aim(o,(0,6,0))
    plane = bpy.data.meshes.new('Deck')
    plane.from_pydata([(-120,-120,-.03),(120,-120,-.03),(120,120,-.03),(-120,120,-.03)],[],[(0,1,2,3)])
    plane.materials.append(slate.bsdf)
    stage.objects.link(bpy.data.objects.new('Deck',plane))
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 6
    scene.cycles.use_denoising = True
    scene.render.resolution_percentage = 100
    scene.render.resolution_x,scene.render.resolution_y = 1120, 800
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = 'PNG'
    return aim


def preview(aim):
    import tempfile
    scene = bpy.context.scene
    for name, target, loc in [('boss',(0,9.1,0),(19,13,52)),
                              ('walker',(0,3.56,0),(10.28,5.68,17)),
                              ('turret',(0,2.08,0),(5.11,5.51,12)),
                              ('drone',(0,0,0),(4,-2.5,10))]:
        for a in actors.values():
            a.collection.hide_render = name != a.name
        bpy.data.objects['Deck'].hide_render = name=='drone'
        scene.camera.location = bvec(loc)
        aim(scene.camera,target)
        scene.render.filepath = str(Path(tempfile.gettempdir()) / ('iron_front_'+name+'.png'))
        bpy.ops.render.render(write_still=True)


drone()
walker()
turret()
boss()
for name in actors:
    tree = occluder(name)
    count = sum(assemble(p,tree) for p in parts.values() if p.prefix==name)
    print(name, count, "tris")
aim = create_stage()
for name, pos in dict(drone=(0, 7, 15), turret=(-8, 0, 14), walker=(7, 0, 14), boss=O).items():
    actors[name].node.location = bvec(pos)
bpy.context.view_layer.objects.active = actors['boss'].node
bpy.ops.wm.save_as_mainfile(filepath=str(source/'hostiles.blend'),compress=True)
for a in actors.values():
    a.node.location = (0,0,0)
bpy.ops.object.select_all(action='DESELECT')
for part in parts.values():
    part.node.select_set(True)
bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=str(public/'hostiles.glb'),export_format='GLB',use_selection=True,
                          export_animations=False,export_materials='NONE',
                          export_vertex_color='ACTIVE',export_active_vertex_color_when_no_material=True)
if "--preview" in sys.argv:
    preview(aim)
